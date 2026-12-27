// Carátula del proyecto: redirige anclas viejas, gestiona pestañas de rutas, rellena anillos/puntos de lectura y cifras de hardware.
import { actualizarAnillo } from "../lib/anillo.ts";
import { redirigirAncla, datosTarjeta, rutasIndice } from "../lib/caratula";
import { almacenPersonal } from "../lib/cuenta-lectura";
import { siguientePestana } from "../lib/portada-proyecto";
import { almacenSeguro, leidos, type Ruta } from "../lib/rutas";
import { leidas, contarLeidas } from "../lib/progreso-lectura";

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
// Lo que depende de la lectura se pinta ya y otra vez cuando se sabe de qué cuenta es.
const pintores: Array<() => void> = [];
const pintar = (f: () => void) => {
  pintores.push(f);
  f();
};
const repintar = () => {
  paginasLeidas = leidas(alm, proyectoId);
  pintores.forEach((f) => f());
};
const { alm } = almacenPersonal(document, almacenSeguro(() => window.localStorage), repintar);
let paginasLeidas = leidas(alm, proyectoId);
// Al volver con «Atrás» la página sale de la caché con lo de antes.
window.addEventListener("pageshow", (e) => {
  if (e.persisted) repintar();
});

if (tablero && /^[\w-]+$/.test(proyectoId)) pintar(() => {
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
      // Solo lo marcado, como en la página de la ruta: abrir una página no completa su paso.
      ruta.pasos.forEach((_, i) => {
        const hecho = Boolean(marcados[i]);
        if (hecho) hechos++;
        const punto = puntos[i];
        if (punto) punto.classList.toggle("is-done", hecho);
      });
      const cont = fila.querySelector<HTMLElement>(".tb-rt-pasos");
      if (cont) cont.setAttribute("aria-label", `${hechos} de ${ruta.pasos.length} pasos`);
    }
  }
});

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
      pintar(() => actualizarAnillo(tarjeta, contarLeidas(paginasLeidas, rutasIndice(indice, proyecto, disciplina)), d.paginas));
    }
  } catch {}
});
