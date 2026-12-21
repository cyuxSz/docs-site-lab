// Tablero de sección /<p>/software/: anillo y tramos de lectura según la ruta activa, y botones «+N».
import { almacenSeguro, rolGuardado, rutaActiva, type Ruta } from "../lib/rutas.ts";
import { claveRolOmitidoSoftware, contarLeidas, etiquetaLectura, leidas } from "../lib/progreso-lectura.ts";
import { objetivoLectura, textoAmbito, textoMasN, tramosGrupo } from "../lib/seccion-tablero.ts";

function parseJsonArray<T>(raw: string | undefined): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function actualizarAnillo(cabecera: Element, hechas: number, total: number): void {
  const anillo = cabecera.querySelector(".tb-anillo");
  const svg = anillo?.querySelector("svg");
  const progreso = cabecera.querySelector("[data-anillo-progreso]");
  const texto = cabecera.querySelector("[data-anillo-texto]");
  const etiqueta = etiquetaLectura(hechas, total);
  if (svg) svg.setAttribute("aria-label", etiqueta);
  if (anillo) anillo.setAttribute("title", etiqueta);
  if (progreso) {
    const circ = Number(progreso.getAttribute("stroke-dasharray")) || 2 * Math.PI * 37;
    const ratio = total > 0 ? Math.min(hechas, total) / total : 0;
    progreso.setAttribute("stroke-dashoffset", String(circ * (1 - ratio)));
  }
  if (texto) {
    const tspan = document.createElementNS("http://www.w3.org/2000/svg", "tspan");
    tspan.setAttribute("class", "tb-anillo-total");
    tspan.setAttribute("fill", "var(--muted)");
    tspan.setAttribute("font-size", "13");
    tspan.setAttribute("font-weight", "600");
    tspan.textContent = `/${total}`;
    texto.replaceChildren(document.createTextNode(String(hechas)), tspan);
  }
}

const raiz = document.querySelector<HTMLElement>("[data-seccion-tablero]");
if (raiz) {
  const proyecto = raiz.dataset.seccionTablero ?? "";
  const rutasSeccion = parseJsonArray<string>(raiz.dataset.seccionRutas).filter((x) => typeof x === "string");
  const rutasProyecto = parseJsonArray<Ruta>(raiz.dataset.rutasProyecto);

  const actualizarLectura = () => {
    if (!/^[\w-]+$/.test(proyecto)) return;
    const alm = almacenSeguro(() => window.localStorage);
    const paginasLeidas = leidas(alm, proyecto);
    const rol = rolGuardado(alm, proyecto, rutasProyecto);
    const idRuta = rutaActiva(alm, proyecto, rutasProyecto) ??
      (rol === alm.get(claveRolOmitidoSoftware(proyecto)) ? null : rol);
    const rutaSel = idRuta ? (rutasProyecto.find((r) => r.id === idRuta) ?? null) : null;
    const objetivo = objetivoLectura(rutasSeccion, rutaSel);

    const cab = raiz.querySelector(".tb-sec-cab");
    if (cab) {
      actualizarAnillo(cab, contarLeidas(paginasLeidas, objetivo.rutas), objetivo.rutas.length);
      const ambito = cab.querySelector("[data-seccion-ambito]");
      if (ambito) ambito.textContent = textoAmbito(objetivo.ruta);
    }

    const objSet = new Set(objetivo.rutas);
    const leidasSet = new Set(paginasLeidas);
    for (const grupo of raiz.querySelectorAll<HTMLElement>(".tb-grupo")) {
      const seg = grupo.querySelector<HTMLElement>(".tb-seg");
      if (!seg) continue;
      const items = [...seg.querySelectorAll<HTMLElement>("i[data-ruta]")];
      const rutasGrupo = items.map((el) => el.dataset.ruta ?? "").filter(Boolean);
      const tramos = tramosGrupo(rutasGrupo, objetivo.rutas, paginasLeidas);
      for (const el of items) {
        const ruta = el.dataset.ruta ?? "";
        const visible = objSet.has(ruta);
        el.hidden = !visible;
        el.classList.toggle("on", visible && leidasSet.has(ruta));
      }
      const hechasGrupo = tramos.filter(Boolean).length;
      seg.setAttribute("aria-label", `${hechasGrupo} de ${tramos.length} páginas leídas`);
    }
  };
  actualizarLectura();
  window.addEventListener("pageshow", (evento) => {
    if (evento.persisted) actualizarLectura();
  });

  const abrirDetalleEnlazado = () => {
    // Abrir solo un destino contenido en este tablero; el enlace sigue siendo una URL fragmento real.
    let id: string;
    try { id = decodeURIComponent(location.hash.slice(1)); } catch { return; }
    if (!id) return;
    const ancla = document.getElementById(id);
    const detalle = ancla?.closest<HTMLDetailsElement>("details.tb-detalle") ??
      ancla?.querySelector<HTMLDetailsElement>("details[data-configuraciones-software]");
    if (!ancla || !detalle || !raiz.contains(detalle) || detalle.open) return;
    detalle.open = true;
    requestAnimationFrame(() => ancla.scrollIntoView({ block: "start" }));
  };
  abrirDetalleEnlazado();
  window.addEventListener("hashchange", abrirDetalleEnlazado);

  const botonesMas = [...raiz.querySelectorAll<HTMLButtonElement>("[data-mas]")];
  const fijarMas = (btn: HTMLButtonElement, abierto: boolean) => {
    const idLista = btn.getAttribute("aria-controls");
    const lista = idLista ? document.getElementById(idLista) : null;
    const n = lista ? lista.querySelectorAll("a").length : Number(btn.dataset.masN ?? 0);
    const grupoNombre = btn.dataset.masGrupo ?? "";
    if (lista) {
      // Al cerrar, los enlaces dejan de ser interactivos antes de que termine el fundido.
      if (!abierto && lista.contains(document.activeElement)) btn.focus();
      lista.inert = !abierto;
      lista.hidden = !abierto;
    }
    btn.setAttribute("aria-expanded", abierto ? "true" : "false");
    btn.textContent = textoMasN(abierto, n);
    if (grupoNombre) {
      btn.setAttribute("aria-label", abierto ? `Menos páginas de ${grupoNombre}` : `${n} páginas más de ${grupoNombre}`);
    }
  };

  for (const btn of botonesMas) {
    const idLista = btn.getAttribute("aria-controls");
    const lista = idLista ? document.getElementById(idLista) : null;
    const nativo = lista?.closest<HTMLDetailsElement>(".tb-mas-nativo");
    if (!lista || !nativo) continue;
    const foco = nativo.contains(document.activeElement) ? document.activeElement : null;
    fijarMas(btn, nativo.open);
    nativo.replaceWith(lista);
    btn.addEventListener("click", () => {
      const estabaAbierto = btn.getAttribute("aria-expanded") === "true";
      for (const otro of botonesMas) {
        if (otro !== btn && otro.getAttribute("aria-expanded") === "true") {
          fijarMas(otro, false);
        }
      }
      fijarMas(btn, !estabaAbierto);
    });
    btn.hidden = false;
    if (foco instanceof HTMLElement) {
      if (lista.contains(foco)) foco.focus();
      else btn.focus();
    }
  }
}
