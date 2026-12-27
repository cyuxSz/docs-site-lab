// Barras laterales de la wiki: plegado en escritorio, cajones en móvil y modo enfoque. La lógica está en src/lib/barras.ts.
import { ANCHO_CAJON, anuncioLectura, barras, etiquetaBarra, guardarBarras, guardarEnfoque, leerBarras, leerEnfoque, visible, type EstadoBarras, type EventoBarras, type Lado } from "../lib/barras.ts";
import { revelarSeccion } from "../lib/lectura.ts";
import { almacenSeguro } from "../lib/rutas.ts";

const hay = document.querySelector("[data-barra]");
if (hay) iniciar();

function iniciar() {
  const html = document.documentElement;
  const alm = almacenSeguro(() => localStorage);
  // Cada lado tiene el botón del riel (escritorio) y el de la cabecera (móvil); solo uno se ve a la vez.
  const botones: Record<Lado, HTMLButtonElement[]> = {
    izq: [...document.querySelectorAll<HTMLButtonElement>("[data-barra=izq]")],
    der: [...document.querySelectorAll<HTMLButtonElement>("[data-barra=der]")],
  };
  const botonEnfoque = document.querySelector<HTMLButtonElement>("[data-boton-enfoque]");
  const velo = document.querySelector<HTMLElement>("[data-barras-velo]");
  const paneles: Record<Lado, HTMLElement | null> = { izq: document.getElementById("barra-izq"), der: document.getElementById("barra-der") };
  // El botón que el usuario ve (los ocultos con display:none no tienen caja).
  const botonVisible = (lado: Lado) => botones[lado].find((b) => b.offsetParent !== null) ?? botones[lado][0];

  const mq = window.matchMedia(`(max-width: ${ANCHO_CAJON - 0.02}px)`);
  // La wiki usa cajones a cualquier ancho. Hardware conserva sus barras y su enfoque transitorio.
  const persistirEnfoque = html.dataset.enfoqueWiki === "1";
  let movil = persistirEnfoque || mq.matches;
  const fondo = persistirEnfoque
    ? [...document.querySelectorAll<HTMLElement>(".doc-wiki > main, .skip-link, .topbar, .riel, .ptabs, .proy-menu, .to-top, body > footer, .aviso-version")]
    : [];
  const enfocables = (contenedor: HTMLElement | null | undefined) =>
    [...(contenedor?.querySelectorAll<HTMLElement>("a[href], button, input, select, textarea, summary, [tabindex]") ?? [])]
      .filter((el) => el.tabIndex >= 0 && !el.matches(":disabled") && el.getClientRects().length && getComputedStyle(el).visibility !== "hidden");
  let estado: EstadoBarras = { ...leerBarras(alm), enfoque: persistirEnfoque && leerEnfoque(alm), cajon: null };

  // El cajón derecho está vacío si no hay #barra-der o su <dl> no tiene hijos elemento (el índice no se muestra en móvil).
  const vacio = (lado: Lado) => lado === "der" && !paneles.der?.querySelector("dl")?.childElementCount
    && !(persistirEnfoque && paneles.der?.querySelector(".toc-box a[href]"));
  // Elemento con foco al abrir un cajón desde cerrado; el foco vuelve a él al cerrar.
  let origen: Element | null = null;

  function aplicar() {
    if (estado.izqPlegada) html.dataset.barraIzq = "plegada";
    else delete html.dataset.barraIzq;
    if (estado.derPlegada) html.dataset.barraDer = "plegada";
    else delete html.dataset.barraDer;
    if (estado.enfoque) html.dataset.enfoque = "1";
    else delete html.dataset.enfoque;
    if (estado.cajon) html.dataset.cajon = estado.cajon;
    else delete html.dataset.cajon;
    for (const lado of ["izq", "der"] as const) {
      const expandido = visible(estado, lado, movil);
      // En la wiki el panel solo es un diálogo mientras está abierto como cajón. Sin JavaScript es parte de la página.
      const caja = persistirEnfoque ? paneles[lado]?.closest(".barra-caja") : null;
      caja?.setAttribute("role", estado.cajon === lado ? "dialog" : "group");
      if (estado.cajon === lado) caja?.setAttribute("aria-modal", "true");
      else caja?.removeAttribute("aria-modal");
      const apertura = persistirEnfoque && lado === "der"
        ? (expandido ? "Ocultar índice" : "Mostrar índice")
        : etiquetaBarra(estado, lado, movil);
      for (const b of botones[lado]) {
        // En la wiki el botón interno solo se muestra en el cajón abierto, y siempre lo cierra.
        const etiqueta = persistirEnfoque && b.classList.contains("barra-btn")
          ? (lado === "izq" ? "Ocultar navegación" : "Ocultar índice")
          : apertura;
        b.setAttribute("aria-expanded", String(expandido));
        b.setAttribute("aria-label", etiqueta);
        b.setAttribute("title", etiqueta);
      }
    }
    botonEnfoque?.setAttribute("aria-pressed", String(estado.enfoque));
    if (velo) velo.hidden = !(movil && estado.cajon);
    for (const zona of fondo) zona.inert = estado.cajon !== null;
  }

  // `foco`: mover el foco al abrir o cerrar un cajón (no al cambiar de ancho ni al entrar en enfoque).
  function despachar(ev: EventoBarras, foco = true) {
    const antes = estado;
    estado = barras(antes, ev);
    if (estado === antes) return false;
    const activoAntes = document.activeElement;
    const focoPrevio = !antes.enfoque && estado.enfoque ? activoAntes : null;
    aplicar();
    // Solo mover el foco si el enfoque ocultó el control que lo tenía.
    if (focoPrevio && focoPrevio !== document.body && focoPrevio !== html && !focoPrevio.getClientRects().length) {
      botonEnfoque?.focus({ preventScroll: true });
    }
    const anuncio = anuncioLectura(antes, estado);
    const vivo = document.querySelector<HTMLElement>("[data-anuncio-lectura]");
    if (anuncio !== null && vivo) vivo.textContent = anuncio;
    if (!movil && ev.tipo !== "enfoque") guardarBarras(alm, estado);
    if (persistirEnfoque && antes.enfoque !== estado.enfoque) {
      guardarEnfoque(alm, estado.enfoque);
      // El paso a paso de los bloques (scripts/bloques.ts) entra y sale con el enfoque.
      document.dispatchEvent(new CustomEvent("wiki:paso-a-paso", { detail: estado.enfoque }));
    }
    if (movil && foco && antes.cajon !== estado.cajon) {
      if (estado.cajon) {
        if (!antes.cajon) origen = activoAntes;
        const panel = paneles[estado.cajon];
        // En hardware, el primer enlace si hay (se salta los botones de organizar). Sin nada que enfocar, el propio cajón: el botón
        // que lo abrió queda tapado.
        const primera = (persistirEnfoque ? null : panel?.querySelector<HTMLElement>("a[href]")) ?? enfocables(panel)[0];
        if (!primera && panel) panel.tabIndex = -1;
        (primera ?? panel)?.focus({ preventScroll: true });
      } else if (antes.cajon) {
        const o = origen as HTMLElement | null;
        origen = null;
        const valido = !!o && o !== document.body && o !== document.documentElement && document.contains(o) && typeof o.focus === "function";
        if (valido) o.focus();
        if (!valido || document.activeElement !== o) botonVisible(antes.cajon)?.focus();
      }
    } else if (!estado.cajon) origen = null;
    return true;
  }

  for (const lado of ["izq", "der"] as const) for (const b of botones[lado]) b.addEventListener("click", () => despachar({ tipo: "alternar", lado, movil, vacio: vacio(lado) }));
  botonEnfoque?.addEventListener("click", () => despachar({ tipo: "enfoque" }, false));
  velo?.addEventListener("click", () => despachar({ tipo: "fuera" }));

  document.addEventListener("wiki:barras", (e) => {
    const accion = (e as CustomEvent<string>).detail;
    if (accion === "izquierda") despachar({ tipo: "alternar", lado: "izq", movil, vacio: vacio("izq") });
    else if (accion === "derecha") despachar({ tipo: "alternar", lado: "der", movil, vacio: vacio("der") });
    else if (accion === "enfoque") despachar({ tipo: "enfoque" }, false);
  });

  document.addEventListener("keydown", (e) => {
    // Buscar y Ayuda pueden abrirse sobre un cajón: el diálogo de arriba manda.
    if (document.querySelector("dialog[open]")) return;
    if (persistirEnfoque && estado.cajon && e.key === "Tab") {
      const cajon = paneles[estado.cajon]?.closest<HTMLElement>(".barra-caja");
      const focos = enfocables(cajon);
      const actual = focos.indexOf(document.activeElement as HTMLElement);
      const limite = e.shiftKey ? 0 : focos.length - 1;
      if (focos.length && (actual < 0 || actual === limite)) {
        e.preventDefault();
        focos[e.shiftKey ? focos.length - 1 : 0].focus();
      }
      return;
    }
    if (e.repeat || e.key !== "Escape") return;
    if (despachar({ tipo: "escape" })) e.preventDefault();
  });

  if (persistirEnfoque) {
    paneles.der?.addEventListener("click", (e) => {
      if (!(e.target instanceof Element) || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      const hash = e.target.closest("a[href^='#']")?.getAttribute("href");
      if (!hash || hash.length < 2) return;
      let destino: HTMLElement | null;
      try { destino = document.getElementById(decodeURIComponent(hash.slice(1))); }
      catch { return; }
      if (!destino) return;
      revelarSeccion(destino);
      despachar({ tipo: "fuera" }, false);
      if (!destino.hasAttribute("tabindex")) destino.tabIndex = -1;
      destino.focus({ preventScroll: true });
    });
  }
  mq.addEventListener("change", (e) => {
    movil = persistirEnfoque || e.matches;
    despachar({ tipo: "fuera" }, false);
    aplicar();
  });

  aplicar();
}
