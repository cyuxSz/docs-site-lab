// Piezas y páginas que hacen referencia a la página abierta.
import { mencionesSoftware, usoDePagina } from "../lib/hw-enlaces";
import { enlacesMencionada } from "../lib/hardware-editor";
import type { PaginaHw, Respuesta } from "./hardware-editor";

interface OpcionesReferencias {
  root: HTMLElement;
  proyecto: string;
  api: (metodo: string, opciones?: { query?: Record<string, string> }) => Promise<Respuesta>;
  paginaActual: () => PaginaHw | null;
  estaEditando: () => boolean;
}

export function conectarReferencias({ root, proyecto, api, paginaActual, estaEditando }: OpcionesReferencias) {
  const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
  const secUsado = $("[data-hw-usado-por-seccion]");
  const listaUsado = $("[data-hw-usado-por-lista]");
  const secMencionada = $("[data-hw-mencionada]");
  const listaMencionada = $("[data-hw-mencionada-lista]");

  function ocultarReferencias() {
    secUsado.hidden = secMencionada.hidden = true;
  }

  // «Usado por»: nodos ROS que usan las piezas enlazadas a esta página (datos del build, solo createElement/textContent).
  function pintarUsadoPor(slug: string) {
    const usos = usoDePagina(root.dataset.hwUsadoPor, slug);
    listaUsado.replaceChildren(
      ...usos.map((u) => {
        const li = document.createElement("li");
        const nombre = document.createElement("strong");
        nombre.textContent = u.label;
        li.append(nombre);
        if (!u.nodos.length) {
          const p = document.createElement("span");
          p.className = "hw-usado-nodos";
          p.textContent = "Ningún nodo ROS lo usa directamente";
          li.append(p);
          return li;
        }
        const nodos = document.createElement("span");
        nodos.className = "hw-usado-nodos";
        for (const n of u.nodos) {
          const a = document.createElement("a");
          a.href = n.href;
          a.textContent = n.label;
          nodos.append(a);
          if (n.plan) nodos.append(" (planeado)");
        }
        li.append(nodos);
        return li;
      }),
    );
    secUsado.hidden = estaEditando() || !usos.length;
  }
  // «Mencionada en»: páginas del proyecto que enlazan a esta. Las de hardware las da la API y las de Software vienen del build:
  // si la consulta falla, quedan las de Software.
  async function pintarMencionada(slug: string) {
    secMencionada.hidden = true;
    const r = await api("GET", { query: { menciona: slug } });
    if (paginaActual()?.slug !== slug) return;
    const enlaces = [...enlacesMencionada(proyecto, r.json?.mencionada), ...mencionesSoftware(root.dataset.hwMencionadaSoftware, slug)];
    listaMencionada.replaceChildren(
      ...enlaces.map((e) => {
        const li = document.createElement("li");
        const a = document.createElement("a");
        a.href = e.href;
        a.textContent = e.titulo;
        li.append(a);
        return li;
      }),
    );
    if (r.json?.parcial === true) {
      const aviso = document.createElement("li");
      aviso.textContent = "Faltan páginas por revisar. Puede haber más menciones.";
      listaMencionada.append(aviso);
    }
    secMencionada.hidden = estaEditando() || !listaMencionada.childElementCount;
  }

  return { pintarUsadoPor, pintarMencionada, ocultarReferencias };
}
