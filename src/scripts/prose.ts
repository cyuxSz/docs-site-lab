// Comportamiento de las páginas de la wiki en el navegador: copiar código, anclas de encabezados, índice con scrollspy,
// vista previa de citas al código, tooltips del glosario, "hace N días" y reporte de errores con el texto seleccionado.
// Todo sale del HTML que ya trae la página: no hay peticiones a GitHub ni innerHTML con texto del repo.
import { urlReportar } from "../lib/acciones.ts";
import { haceDias } from "../lib/novedades.ts";
import { decodificarAncla, enlaceGlosario } from "../lib/lectura.ts";
import {
  MENSAJE_SIN_COPIA,
  claveDeEnlace,
  etiquetaLineas,
  filasVista,
  modoVista,
  posicionVista,
  type ClaveEnlace,
} from "../lib/vista-codigo.ts";

const prose = document.querySelector<HTMLElement>(".prose");

// Aviso para lectores de pantalla (copiado, etc.).
const live = document.createElement("div");
live.className = "sr-only";
live.setAttribute("role", "status");
live.setAttribute("aria-live", "polite");
document.body.append(live);
const say = (text: string) => {
  live.textContent = text;
  setTimeout(() => (live.textContent = ""), 2500);
};

// Copia al portapapeles; si la API no existe o falla (sin HTTPS, permisos), prueba con un textarea y execCommand.
async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // sigue con el respaldo
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.readOnly = true;
  ta.setAttribute("aria-hidden", "true");
  ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
  document.body.append(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

if (prose) {
  // --- Copiar código: botón en cada bloque (los de Mermaid se dibujan aparte y no llevan botón) ---
  prose.querySelectorAll<HTMLElement>("pre").forEach((pre) => {
    if (pre.querySelector("code.language-mermaid")) return;
    const wrap = document.createElement("div");
    wrap.className = "code-wrap";
    pre.replaceWith(wrap);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "copy-btn";
    btn.textContent = "Copiar";
    btn.setAttribute("aria-label", "Copiar el código");
    btn.addEventListener("click", async () => {
      const ok = await copy(pre.textContent ?? "");
      btn.textContent = ok ? "Copiado" : "No se pudo";
      say(ok ? "Código copiado" : "No se pudo copiar el código");
      setTimeout(() => (btn.textContent = "Copiar"), 2000);
    });
    wrap.append(pre, btn);
  });

  // --- Anclas: ícono de enlace en h2/h3 que además copia la URL ---
  prose.querySelectorAll<HTMLElement>("h2[id], h3[id]").forEach((h) => {
    const a = document.createElement("a");
    a.className = "anchor";
    a.href = `#${h.id}`;
    a.setAttribute("aria-label", `Enlace a la sección ${h.textContent}`);
    a.setAttribute("data-pagefind-ignore", "");
    a.innerHTML =
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1"></path><path d="M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"></path></svg>';
    a.addEventListener("click", async () => {
      // La navegación al #id sigue su curso (queda en el historial); además se copia la URL completa.
      const ok = await copy(new URL(a.getAttribute("href")!, location.href).href);
      if (ok) {
        a.dataset.copiado = "1";
        say("Enlace copiado");
        setTimeout(() => delete a.dataset.copiado, 1800);
      }
    });
    // El acceso para copiar queda separado del control plegable, incluso con la tarjeta cerrada.
    const estacion = h.closest(".wiki-estacion > details > summary")?.closest(".wiki-estacion");
    (estacion ?? h).append(a);
  });
}

// --- Índice "En esta página": resalta la sección visible ---
const tocLinks = [...document.querySelectorAll<HTMLAnchorElement>(".toc a[href^='#']")];
if (tocLinks.length && "IntersectionObserver" in window) {
  const heads = tocLinks.map((a) => document.getElementById(decodificarAncla(a.hash))).filter((h): h is HTMLElement => Boolean(h));
  const visible = new Set<Element>();
  const mark = (current: Element | undefined) => {
    for (const a of tocLinks) {
      if (current && a.hash === `#${current.id}`) a.setAttribute("aria-current", "true");
      else a.removeAttribute("aria-current");
    }
  };
  // Banda superior de la ventana (bajo la barra fija): el primer encabezado dentro de ella es el activo; si ninguno,
  // se queda el último que ya pasó.
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) e.isIntersecting ? visible.add(e.target) : visible.delete(e.target);
      const first = heads.find((h) => visible.has(h));
      if (first) return mark(first);
      const passed = heads.filter((h) => h.getBoundingClientRect().top < 100);
      mark(passed[passed.length - 1]);
    },
    { rootMargin: "-90px 0px -65% 0px" },
  );
  heads.forEach((h) => io.observe(h));
}

// --- Popovers (citas y glosario): un solo elemento role="tooltip" que se mueve junto al ancla ---
const pop = document.createElement("div");
pop.id = "popover-wiki";
pop.className = "popover";
pop.setAttribute("role", "tooltip");
pop.hidden = true;
document.body.append(pop);
let anchor: HTMLElement | null = null;
let timer = 0;

function place(el: HTMLElement) {
  const r = el.getBoundingClientRect();
  const w = pop.offsetWidth;
  const left = Math.max(8, Math.min(r.left + scrollX, scrollX + innerWidth - w - 8));
  let top = r.bottom + scrollY + 8;
  // Si no cabe debajo, va encima del ancla.
  if (r.bottom + pop.offsetHeight + 16 > innerHeight && r.top > pop.offsetHeight + 16) top = r.top + scrollY - pop.offsetHeight - 8;
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;
}

function show(el: HTMLElement, fill: (box: HTMLElement) => void) {
  clearTimeout(timer);
  if (anchor && anchor !== el) anchor.removeAttribute("aria-describedby");
  anchor = el;
  pop.replaceChildren();
  fill(pop);
  pop.hidden = false;
  el.setAttribute("aria-describedby", pop.id);
  place(el);
}

function hide(delay = 0) {
  clearTimeout(timer);
  timer = window.setTimeout(() => {
    pop.hidden = true;
    anchor?.removeAttribute("aria-describedby");
    anchor = null;
  }, delay);
}

// Pasar el cursor al propio popover (p. ej. al enlace "Ver glosario") no lo cierra.
pop.addEventListener("mouseenter", () => clearTimeout(timer));
pop.addEventListener("mouseleave", () => hide(120));
document.addEventListener("keydown", (e) => e.key === "Escape" && !pop.hidden && hide());
addEventListener("scroll", () => !pop.hidden && anchor && place(anchor), { passive: true });

const hoverDevice = matchMedia("(hover: hover) and (pointer: fine)");

// --- Vista previa de citas: enlaces a github.com/<repo>/blob/<sha>/<ruta>#L.. con sus líneas incrustadas en la página ---
const templates = new Map<string, HTMLTemplateElement>();
document.querySelectorAll<HTMLTemplateElement>("template[data-cita]").forEach((t) => templates.set(t.dataset.cita!, t));

const MARGEN_BORDE = 16;

const vista = document.createElement("div");
vista.id = "vista-codigo";
vista.className = "vista-codigo";
vista.hidden = true;
document.body.append(vista);

// Hoja inferior sobre <dialog> con showModal() para atrapar el foco y marcar el fondo como inert.
const hoja = document.createElement("dialog");
hoja.className = "vista-codigo vista-codigo-hoja";
hoja.setAttribute("role", "dialog");
hoja.setAttribute("aria-modal", "true");
hoja.setAttribute("aria-label", "Vista previa de código");

let vistaAncla: HTMLAnchorElement | null = null;
let vistaTimer = 0;
let vistaEsHoja = false;

function placeVista(el: HTMLElement) {
  if (vistaEsHoja) return;
  const r = el.getBoundingClientRect();
  const pos = posicionVista(
    { top: r.top, bottom: r.bottom, left: r.left },
    { ancho: vista.offsetWidth, alto: vista.offsetHeight },
    { ancho: innerWidth, alto: innerHeight },
  );
  const maxLeft = Math.max(MARGEN_BORDE, innerWidth - vista.offsetWidth - MARGEN_BORDE);
  const left = Math.max(MARGEN_BORDE, Math.min(pos.left, maxLeft));
  vista.style.left = `${left}px`;
  vista.style.top = `${pos.top}px`;
  vista.dataset.lado = pos.lado;
}

function hideVista(delay = 0) {
  clearTimeout(vistaTimer);
  const cerrar = () => {
    const ancla = vistaAncla;
    const eraHoja = vistaEsHoja;
    vistaEsHoja = false;
    vistaAncla = null;
    vista.hidden = true;
    vista.classList.add("vista-codigo");
    vista.style.left = "";
    vista.style.top = "";
    delete vista.dataset.lado;
    ancla?.removeAttribute("aria-describedby");
    if (eraHoja) {
      if (hoja.open && typeof hoja.close === "function") hoja.close();
      else hoja.removeAttribute("open");
      hoja.remove();
      ancla?.focus();
    }
  };
  if (delay > 0) vistaTimer = window.setTimeout(cerrar, delay);
  else cerrar();
}

function showCita(
  a: HTMLAnchorElement,
  clave: ClaveEnlace,
  t: HTMLTemplateElement | undefined,
  modo: "panel" | "hoja" = modoVista(innerWidth),
) {
  hide();
  clearTimeout(vistaTimer);
  if (vistaAncla && vistaAncla !== a) vistaAncla.removeAttribute("aria-describedby");
  vistaAncla = a;
  vistaEsHoja = modo === "hoja";
  const contenedor = vistaEsHoja ? hoja : vista;
  contenedor.replaceChildren();

  if (vistaEsHoja) {
    vista.hidden = true;
    vista.classList.remove("vista-codigo");
    const asa = document.createElement("div");
    asa.className = "vista-codigo-asa";
    asa.setAttribute("aria-hidden", "true");
    hoja.append(asa);
  } else {
    if (hoja.open && typeof hoja.close === "function") hoja.close();
    else hoja.removeAttribute("open");
    hoja.remove();
    vista.className = "vista-codigo";
    vista.setAttribute("role", "tooltip");
    vista.setAttribute("aria-label", "Vista previa de código");
  }

  const start = t ? Number(t.dataset.start ?? clave.start) : clave.start;
  const end = t ? Number(t.dataset.end ?? clave.end) : clave.end;

  const cab = document.createElement("div");
  cab.className = "vista-codigo-cabecera";
  const ruta = document.createElement("span");
  ruta.className = "vista-codigo-ruta";
  ruta.textContent = t?.dataset.file ?? clave.file;
  const etiq = document.createElement("span");
  etiq.className = "vista-codigo-etiqueta";
  etiq.textContent = etiquetaLineas(start, end);
  cab.append(ruta, etiq);
  contenedor.append(cab);

  const cuerpo = document.createElement("div");
  cuerpo.className = "vista-codigo-lineas";
  if (t) {
    const raw = t.content.querySelector("code")?.textContent ?? "";
    const lines = raw ? raw.split(/\r?\n/) : [];
    const desde = t.dataset.desde !== undefined ? Number(t.dataset.desde) : undefined;
    const filas = filasVista({
      start,
      end,
      lines,
      ...(desde !== undefined ? { desde, contexto: lines } : {}),
    });
    const bloque = document.createElement("div");
    bloque.className = "vista-codigo-bloque";
    for (const f of filas) {
      const fila = document.createElement("div");
      fila.className = f.citada ? "vista-codigo-fila vista-codigo-citada" : "vista-codigo-fila";
      if (f.citada) fila.dataset.citada = "";
      const num = document.createElement("span");
      num.className = "vista-codigo-num";
      num.textContent = String(f.n);
      const txt = document.createElement("code");
      txt.className = "vista-codigo-texto";
      txt.textContent = f.texto;
      fila.append(num, txt);
      bloque.append(fila);
    }
    cuerpo.append(bloque);
    if (t.dataset.truncated) {
      const more = document.createElement("p");
      more.className = "vista-codigo-mas";
      more.textContent = "…";
      cuerpo.append(more);
    }
  } else {
    const aviso = document.createElement("p");
    aviso.className = "vista-codigo-sin-copia";
    aviso.textContent = MENSAJE_SIN_COPIA;
    cuerpo.append(aviso);
  }
  contenedor.append(cuerpo);

  if (vistaEsHoja) {
    const acciones = document.createElement("div");
    acciones.className = "vista-codigo-acciones";
    const abrir = document.createElement("a");
    abrir.className = "vista-codigo-abrir";
    abrir.href = a.href;
    abrir.target = "_blank";
    abrir.rel = "noopener noreferrer";
    abrir.textContent = "Abrir en GitHub";
    const cerrar = document.createElement("button");
    cerrar.type = "button";
    cerrar.className = "vista-codigo-cerrar";
    cerrar.textContent = "Cerrar";
    cerrar.addEventListener("click", () => hideVista());
    acciones.append(abrir, cerrar);
    hoja.append(acciones);
    if (!hoja.isConnected) document.body.append(hoja);
    if (typeof hoja.showModal === "function") {
      if (!hoja.open) hoja.showModal();
    } else {
      hoja.setAttribute("open", "");
    }
    cerrar.focus();
  } else {
    vista.hidden = false;
    a.setAttribute("aria-describedby", vista.id);
    placeVista(a);
  }
}

vista.addEventListener("mouseenter", () => {
  if (!vistaEsHoja) clearTimeout(vistaTimer);
});
vista.addEventListener("mouseleave", () => {
  if (!vistaEsHoja) hideVista(120);
});
hoja.addEventListener("cancel", (e) => {
  e.preventDefault();
  hideVista();
});
hoja.addEventListener("close", () => {
  if (vistaEsHoja) hideVista();
});
hoja.addEventListener("click", (e) => {
  if (e.target !== hoja || e.detail === 0) return;
  const r = hoja.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) hideVista();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && (!vista.hidden || hoja.isConnected)) hideVista();
});
addEventListener("scroll", () => !vista.hidden && !vistaEsHoja && vistaAncla && placeVista(vistaAncla), { passive: true });

prose?.querySelectorAll<HTMLAnchorElement>("a[href*='/blob/']").forEach((a) => {
  const clave = claveDeEnlace(a.getAttribute("href") ?? a.href);
  if (!clave) return;
  const t = templates.get(clave.key);
  a.addEventListener("mouseenter", () => {
    if (hoverDevice.matches && modoVista(innerWidth) === "panel") showCita(a, clave, t, "panel");
  });
  a.addEventListener("mouseleave", () => {
    if (!vistaEsHoja) hideVista(120);
  });
  a.addEventListener("focus", () => {
    if (a.matches(":focus-visible") && modoVista(innerWidth) === "panel") showCita(a, clave, t, "panel");
  });
  a.addEventListener("blur", () => {
    if (!vistaEsHoja) hideVista();
  });
  a.addEventListener("click", (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; // abrir en otra pestaña o ventana, o descargar
    if (modoVista(innerWidth) === "hoja" && !hoverDevice.matches) {
      e.preventDefault();
      showCita(a, clave, t, "hoja");
    }
  });
});

// --- Glosario: <abbr class="glosa" data-def> con la definición en un tooltip ---
const glosarioUrl = enlaceGlosario(prose?.dataset.glosario);
function showGlosa(el: HTMLElement) {
  show(el, (box) => {
    const def = document.createElement("p");
    def.textContent = el.dataset.def ?? "";
    box.append(def);
    if (glosarioUrl) {
      const link = document.createElement("a");
      link.href = glosarioUrl;
      link.textContent = "Ver glosario";
      box.append(link);
    }
  });
}
prose?.querySelectorAll<HTMLElement>("abbr.glosa").forEach((el) => {
  el.addEventListener("mouseenter", () => hoverDevice.matches && showGlosa(el));
  el.addEventListener("mouseleave", () => hide(120));
  el.addEventListener("focus", () => el.matches(":focus-visible") && showGlosa(el));
  el.addEventListener("blur", () => hide(120));
  // Táctil: un toque abre o cierra la definición sin mover la página.
  el.addEventListener("click", () => {
    if (hoverDevice.matches) return;
    anchor === el && !pop.hidden ? hide() : showGlosa(el);
  });
});
// Un toque fuera cierra el popover.
document.addEventListener("click", (e) => {
  const t = e.target as Element;
  if (!pop.hidden && !pop.contains(t) && !t.closest("abbr.glosa")) hide();
});

// --- "Actualizado ... · hace N días", calculado aquí para que no quede viejo en un sitio estático ---
document.querySelectorAll<HTMLTimeElement>("time[data-hace]").forEach((t) => {
  const texto = haceDias(t.dateTime);
  if (!texto) return;
  const s = document.createElement("span");
  s.className = "muted";
  s.textContent = ` · ${texto}`;
  t.after(s);
});

// --- Reportar un error: si hay texto seleccionado dentro del artículo, se cita en el enlace al hacer clic ---
const seleccionado = () => {
  const sel = getSelection();
  const text = sel?.toString().trim() ?? "";
  return text && sel?.anchorNode && prose?.contains(sel.anchorNode) ? text : "";
};
document.querySelectorAll<HTMLAnchorElement>("a[data-reportar]").forEach((a) => {
  // Al pulsar el enlace el navegador puede soltar la selección antes del clic: se guarda al empezar el gesto.
  let guardada = "";
  a.addEventListener("pointerdown", () => (guardada = seleccionado()));
  a.addEventListener("click", () => {
    const d = a.dataset;
    a.href = urlReportar(d.repo!, { title: d.title!, route: d.route!, path: d.path! }, seleccionado() || guardada);
    guardada = "";
  });
});
