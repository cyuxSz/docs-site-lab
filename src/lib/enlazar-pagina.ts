// «Enlace a otra página» del editor: páginas del proyecto (software, electrónica y mecánica) y búsqueda por título. Sin DOM.
// El enlace lleva la dirección de la página, que no cambia al renombrarla. Lo cubre tests/ola6-enlazar.test.mjs.
import { urlPagina, type PaginaIndice } from "./hardware-editor.ts";

export interface Destino {
  titulo: string;
  href: string;
  area: string;
}
export const MAX_RESULTADOS = 30;

const plegar = (t: string): string => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

// De /<proyecto>/paginas.json (los datos del grafo de la wiki).
export function destinosSoftware(json: unknown): Destino[] {
  const nodos = (json as { nodes?: unknown } | null)?.nodes;
  if (!Array.isArray(nodos)) return [];
  return nodos.flatMap((n) => (typeof n?.label === "string" && typeof n.route === "string" && /^\/(?!\/)/.test(n.route) ? [{ titulo: n.label, href: n.route, area: "Software" }] : []));
}
export const destinosDisciplina = (proyecto: string, disciplina: string, etiqueta: string, indice: PaginaIndice[]): Destino[] =>
  indice.map((p) => ({ titulo: p.titulo, href: urlPagina(proyecto, disciplina, p.slug), area: etiqueta }));

// Todas las palabras, en cualquier orden y sin acentos. Primero los títulos que empiezan por lo escrito.
export function buscarDestinos(lista: Destino[], consulta: string, max = MAX_RESULTADOS): Destino[] {
  const q = plegar(consulta).trim();
  const palabras = q.split(/\s+/).filter(Boolean);
  const hallados = lista.filter((d) => palabras.every((p) => plegar(d.titulo).includes(p)));
  const empieza = (d: Destino) => q !== "" && plegar(d.titulo).startsWith(q);
  return [...hallados.filter(empieza), ...hallados.filter((d) => !empieza(d))].slice(0, max);
}

// `texto`: lo que estaba seleccionado; si no hay, el título. Los signos de Markdown se escapan para que se lean tal cual.
export function mdEnlace(d: Destino, texto = ""): string {
  const visible = (texto.trim() || d.titulo).replace(/[\\`*_[\]<>~&]/g, "\\$&");
  return `[${visible}](${d.href.replace(/[()\s<>]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`)})`;
}
