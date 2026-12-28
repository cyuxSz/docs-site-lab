// Historial del editor de hardware: lista las versiones anteriores de la página abierta y permite verlas, compararlas y restaurarlas.
import { pintarTexto } from "../lib/borradores";
import { fechaRelativa } from "../lib/comentarios";
import { compararVersiones, pintarDiferencias } from "../lib/comparar-versiones";
import type { PaginaHw, Respuesta } from "./hardware-editor";

interface OpcionesHistorial {
  senal: AbortSignal;
  api: (metodo: string, opciones?: { query?: Record<string, string>; cuerpo?: Record<string, unknown> }) => Promise<Respuesta>;
  msg: (r: Respuesta) => string;
  pintarMd: (destino: HTMLElement, md: string, titulo?: string) => Promise<boolean>;
  mostrarEstado: (texto: string) => void;
  mostrarError: (texto: string) => void;
  // El editor es el dueño de la página abierta: se consulta en cada acción porque cambia.
  paginaActual: () => PaginaHw | null;
  estaEditando: () => boolean;
  esEditable: () => boolean;
  alRestaurar: (p: PaginaHw) => Promise<void>;
  // Descarta el Markdown que se esté dibujando en `destino`.
  anularPintura: (destino: HTMLElement) => void;
}

export function conectarHistorial({ senal, api, msg, pintarMd, mostrarEstado, mostrarError, paginaActual, estaEditando, esEditable, alRestaurar, anularPintura }: OpcionesHistorial) {
  const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
  const escuchar = (el: EventTarget, tipo: string, fn: (e: any) => unknown) => el.addEventListener(tipo, fn, { signal: senal });
  const historial = $<HTMLDetailsElement>("[data-hw-historial]");
  const historialEstado = $("[data-hw-historial-estado]");
  const listaRevisiones = $("[data-hw-revisiones]");

  let consulta = 0;
  async function cargarHistorial() {
    const pagina = paginaActual();
    if (!pagina) return;
    const esta = ++consulta;
    historialEstado.textContent = "Cargando historial…";
    listaRevisiones.replaceChildren();
    const r = await api("GET", { query: { pagina: pagina.slug, revisiones: "1" } });
    if (esta !== consulta || paginaActual()?.slug !== pagina.slug) return; // mientras llegaba se guardó o se abrió otra página
    if (r.status !== 200 || !Array.isArray(r.json?.revisiones)) {
      historialEstado.textContent = msg(r);
      return;
    }
    const revs = r.json.revisiones as { n: number; titulo: string; autor: string; actualizado: string; version: number }[];
    historialEstado.textContent = revs.length ? "" : "Todavía no hay versiones anteriores.";
    listaRevisiones.replaceChildren(
      ...revs.map((rev) => {
        const li = document.createElement("li");
        const linea = document.createElement("span");
        linea.textContent = `Versión ${rev.version} · ${rev.autor} · `;
        const t = document.createElement("time");
        t.dateTime = rev.actualizado;
        t.textContent = fechaRelativa(rev.actualizado) || rev.actualizado;
        linea.append(t);
        const acciones = document.createElement("span");
        acciones.className = "hw-version-acciones";
        const boton = (clase: string, texto: string, nombre: string) => {
          const b = document.createElement("button");
          b.type = "button";
          b.className = `btn ${clase}`;
          b.dataset.n = String(rev.n);
          b.dataset.version = String(rev.version);
          b.textContent = texto;
          b.setAttribute("aria-label", nombre);
          acciones.append(b);
        };
        // El servidor solo entrega el contenido de una versión anterior a quien edita.
        if (esEditable()) {
          boton("hw-version-abrir", "Ver", `Ver la versión ${rev.version}`);
          boton("hw-version-dif", "Comparar", `Comparar la versión ${rev.version} con la actual`);
          boton("hw-restaurar", "Restaurar", `Restaurar la versión ${rev.version}`);
        }
        li.append(linea, ...(esEditable() ? [acciones] : []));
        return li;
      }),
    );
  }
  escuchar(historial, "toggle", () => {
    if (historial.open) void cargarHistorial();
  });
  escuchar(listaRevisiones, "click", (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>("button[data-n]");
    if (!b || !paginaActual()) return;
    if (b.classList.contains("hw-restaurar")) void restaurarVersion(b);
    else void abrirVersion(b);
  });
  // Restaurar guarda la actual en el historial y crea una versión nueva: no borra nada.
  async function restaurarVersion(b: HTMLButtonElement): Promise<void> {
    const pagina = paginaActual();
    if (!pagina) return;
    if (estaEditando()) {
      historialEstado.textContent = "Guarda o cancela lo que estás editando antes de restaurar una versión.";
      return;
    }
    b.disabled = true;
    mostrarEstado("");
    mostrarError("");
    historialEstado.textContent = "";
    const r = await api("POST", { cuerpo: { accion: "restaurar", pagina: pagina.slug, revision: Number(b.dataset.n), versionRevision: Number(b.dataset.version), version: pagina.version } });
    b.disabled = false;
    if (r.status !== 200 || !r.json?.pagina) {
      if (r.status === 409 && r.json?.codigo === "revision") await cargarHistorial();
      historialEstado.textContent = msg(r);
      return;
    }
    await alRestaurar(r.json.pagina);
    mostrarEstado("Versión restaurada");
    await cargarHistorial();
  }

  // Ver y comparar una versión anterior, antes de decidir si se restaura.
  const dlgVersion = $<HTMLDialogElement>("#hw-version");
  const versionTitulo = $("#hw-version-titulo");
  const versionNota = $("[data-hw-version-nota]");
  const versionLectura = $("[data-hw-version-lectura]");
  const versionDif = $("[data-hw-version-dif]");
  const versionError = $("[data-hw-version-error]");
  const btnVersionVer = $<HTMLButtonElement>("[data-hw-version-ver]");
  const btnVersionComparar = $<HTMLButtonElement>("[data-hw-version-comparar]");
  const btnVersionRestaurar = $<HTMLButtonElement>("[data-hw-version-restaurar]");
  let origenVersion: HTMLButtonElement | null = null;
  function modoVersion(comparar: boolean) {
    versionLectura.hidden = comparar;
    versionDif.hidden = !comparar;
    btnVersionVer.setAttribute("aria-pressed", String(!comparar));
    btnVersionComparar.setAttribute("aria-pressed", String(comparar));
  }
  async function abrirVersion(b: HTMLButtonElement) {
    const actual = paginaActual();
    if (!actual || dlgVersion.open) return;
    origenVersion = b;
    const version = Number(b.dataset.version);
    versionTitulo.textContent = `Versión ${version}`;
    versionNota.textContent = "Cargando versión…";
    versionLectura.replaceChildren();
    versionDif.replaceChildren();
    pintarTexto(versionError, "");
    btnVersionRestaurar.hidden = true;
    modoVersion(b.classList.contains("hw-version-dif"));
    dlgVersion.showModal();
    versionTitulo.focus();
    const r = await api("GET", { query: { pagina: actual.slug, revision: b.dataset.n ?? "", version: String(version) } });
    if (!dlgVersion.open || origenVersion !== b) return;
    const rev = r.status === 200 ? r.json?.revision : null;
    if (!rev || typeof rev.md !== "string") {
      versionNota.textContent = "";
      pintarTexto(versionError, r.status === 404 ? "Esa versión ya no está en el historial. Cierra y vuelve a abrirlo." : msg(r));
      return;
    }
    versionNota.textContent = `${rev.titulo} · ${rev.autor} · ${fechaRelativa(rev.actualizado) || rev.actualizado}`;
    pintarDiferencias(versionDif, compararVersiones(rev, actual), { antes: `la versión ${version}`, despues: "la actual" });
    btnVersionRestaurar.hidden = !esEditable();
    await pintarMd(versionLectura, rev.md, rev.titulo);
  }
  escuchar(btnVersionVer, "click", () => modoVersion(false));
  escuchar(btnVersionComparar, "click", () => modoVersion(true));
  escuchar(dlgVersion.querySelector("[data-hw-no]")!, "click", () => dlgVersion.close());
  escuchar(btnVersionRestaurar, "click", () => {
    const b = listaRevisiones.querySelector<HTMLButtonElement>(`button.hw-restaurar[data-version="${origenVersion?.dataset.version}"]`);
    dlgVersion.close();
    if (b) void restaurarVersion(b);
  });
  escuchar(dlgVersion, "close", () => {
    // Invalida una pintura en curso y suelta los visores de la versión cerrada.
    anularPintura(versionLectura);
    versionLectura.replaceChildren();
    (origenVersion?.isConnected ? origenVersion : historial.querySelector<HTMLElement>("summary"))?.focus();
    origenVersion = null;
  });

  return { cargarHistorial };
}
