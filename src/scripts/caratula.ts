// Carátula del proyecto: redirige anclas viejas, gestiona pestañas de rutas, rellena anillos/puntos de lectura y cifras de hardware.
import { redirigirAncla, datosTarjeta, rutasIndice } from "../lib/caratula";
import { siguientePestana } from "../lib/portada-proyecto";
import { almacenSeguro, leidos, type Ruta } from "../lib/rutas";
import { leidas, contarLeidas, etiquetaLectura } from "../lib/progreso-lectura";

const id = location.pathname.split("/")[1] ?? "";

// replace: la carátula no queda en el historial y «atrás» no rebota.
// El id sale de la URL: si no es un id válido, no se redirige a ninguna parte.
const idValido = /^[\w-]+$/.test(id);
const destino = idValido ? redirigirAncla(id, location.hash) : null;
if (destino) location.replace(destino);

function parseJsonArray<T>(raw: string | null | undefined): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function actualizarAnillo(areaEl: Element, hechas: number, total: number): void {
  const svg = areaEl.querySelector("svg");
  const anillo = areaEl.querySelector(".tb-anillo");
  const progreso = areaEl.querySelector("[data-anillo-progreso]");
  const texto = areaEl.querySelector("[data-anillo-texto]");
  const etiqueta = etiquetaLectura(hechas, total);
  if (svg) svg.setAttribute("aria-label", etiqueta);
  if (anillo) anillo.setAttribute("title", etiqueta);
  if (progreso) {
    const circ = Number(progreso.getAttribute("stroke-dasharray")) || 2 * Math.PI * 30;
    const ratio = total > 0 ? Math.min(hechas, total) / total : 0;
    progreso.setAttribute("stroke-dashoffset", String(circ * (1 - ratio)));
  }
  if (texto) {
    const tspan = document.createElementNS("http://www.w3.org/2000/svg", "tspan");
    tspan.setAttribute("class", "tb-anillo-total");
    tspan.setAttribute("fill", "var(--muted)");
    tspan.setAttribute("font-size", "12");
    tspan.setAttribute("font-weight", "600");
    tspan.textContent = `/${total}`;
    texto.replaceChildren(document.createTextNode(String(hechas)), tspan);
  }
}

// Pestañas de «Rutas para empezar» con ratón y teclado.
const tablist = document.querySelector<HTMLElement>('.tb-rutas [role="tablist"]');
if (tablist) {
  const tabs = [...tablist.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  const paneles = [...document.querySelectorAll<HTMLElement>('.tb-rutas [role="tabpanel"]')];
  const activar = (indice: number, enfocar: boolean) => {
    const objetivo = tabs[indice];
    if (!objetivo) return;
    const panelId = objetivo.getAttribute("aria-controls");
    tabs.forEach((tab, i) => {
      const activo = i === indice;
      tab.setAttribute("aria-selected", activo ? "true" : "false");
      tab.setAttribute("tabindex", activo ? "0" : "-1");
    });
    paneles.forEach((panel) => {
      panel.hidden = panel.id !== panelId;
    });
    if (enfocar) objetivo.focus();
  };

  tabs.forEach((tab, i) => {
    tab.addEventListener("click", () => activar(i, false));
    tab.addEventListener("keydown", (ev) => {
      const siguiente = siguientePestana(i, tabs.length, ev.key);
      if (siguiente === null) return;
      ev.preventDefault();
      activar(siguiente, true);
    });
  });
}

// Anillos de lectura y puntos de progreso en rutas desde localStorage.
const tablero = document.querySelector<HTMLElement>("[data-proyecto-tablero]");
const proyectoId = tablero?.dataset.proyectoTablero ?? (idValido ? id : "");
const alm = almacenSeguro(() => window.localStorage);
const paginasLeidas = /^[\w-]+$/.test(proyectoId) ? leidas(alm, proyectoId) : [];

if (tablero && /^[\w-]+$/.test(proyectoId)) {
  const areaSw = tablero.querySelector<HTMLElement>('.tb-areas [data-lectura-area="software"]');
  if (areaSw) {
    const rutasSw = parseJsonArray<string>(areaSw.dataset.lecturaRutas).filter((x) => typeof x === "string");
    actualizarAnillo(areaSw, contarLeidas(paginasLeidas, rutasSw), rutasSw.length);
  }

  const rutasBox = tablero.querySelector<HTMLElement>(".tb-rutas[data-rutas]");
  const rutas = parseJsonArray<Ruta>(rutasBox?.dataset.rutas);
  if (rutasBox && rutas.length > 0) {
    const filas = [...rutasBox.querySelectorAll<HTMLElement>(".tb-rt[data-ruta-id]")];
    for (const ruta of rutas) {
      if (!ruta || typeof ruta.id !== "string" || !Array.isArray(ruta.pasos)) continue;
      const fila = filas.find((x) => x.dataset.rutaId === ruta.id);
      if (!fila) continue;
      const marcados = leidos(alm, proyectoId, ruta);
      const puntos = [...fila.querySelectorAll<HTMLElement>("[data-ruta-paso]")];
      let hechos = 0;
      ruta.pasos.forEach((paso, i) => {
        const rutaSinHash = typeof paso?.route === "string" ? paso.route.split("#")[0] : "";
        const hecho = Boolean(marcados[i] || (rutaSinHash && paginasLeidas.includes(rutaSinHash)));
        if (hecho) hechos++;
        const punto = puntos[i];
        if (punto) punto.classList.toggle("is-done", hecho);
      });
      const cont = fila.querySelector<HTMLElement>(".tb-rt-pasos");
      if (cont) cont.setAttribute("aria-label", `${hechos} de ${ruta.pasos.length} pasos`);
    }
  }
}

document.querySelectorAll<HTMLElement>("[data-caratula-hw]").forEach(async (tarjeta) => {
  const fecha = tarjeta.querySelector<HTMLTimeElement>("[data-caratula-fecha]");
  const proyecto = tarjeta.dataset.proyecto ?? "";
  const disciplina = tarjeta.dataset.caratulaHw ?? "";
  try {
    const q = new URLSearchParams({ proyecto, disciplina });
    const r = await fetch(`/api/hardware/?${q}`, { credentials: "same-origin" });
    if (r.status !== 200) return;
    const indice = await r.json();
    const d = datosTarjeta(indice);
    // Sin sesión, con error o con otra forma: el hueco queda vacío y la tarjeta sigue siendo un enlace.
    if (!d) return;
    if (fecha && d.actualizado) {
      fecha.dateTime = d.actualizado;
      fecha.textContent = `Editado ${new Date(d.actualizado).toLocaleDateString("es-MX", { dateStyle: "medium", timeZone: "America/Monterrey" })}`;
      fecha.hidden = false;
    }
    if (tablero?.contains(tarjeta) && proyecto === proyectoId && /^[\w-]+$/.test(proyecto) && /^[\w-]+$/.test(disciplina)) {
      // Solo cuentan las páginas del índice actual: las borradas siguen en la lista de leídas.
      actualizarAnillo(tarjeta, contarLeidas(paginasLeidas, rutasIndice(indice, proyecto, disciplina)), d.paginas);
    }
  } catch {}
});
