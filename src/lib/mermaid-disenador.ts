// Operaciones de texto del diseñador de Mermaid: puras, sin DOM ni importaciones. El texto es la única fuente de verdad;
// cada operación devuelve un texto nuevo (o el mismo si no aplica). Las etiquetas siempre pasan por `limpiarEtiqueta`.

export const PLANTILLA_MERMAID = 'flowchart LR\n  a["Entrada"] --> b["Salida"]';
export const MAX_ETIQUETA = 80;

export interface Forma {
  id: string;
  nombre: string;
  abre: string;
  cierra: string;
}
export const FORMAS: Forma[] = [
  { id: "rectangulo", nombre: "Rectángulo", abre: "[", cierra: "]" },
  { id: "redondeado", nombre: "Redondeado", abre: "(", cierra: ")" },
  { id: "rombo", nombre: "Rombo", abre: "{", cierra: "}" },
  { id: "circulo", nombre: "Círculo", abre: "((", cierra: "))" },
];

export interface Nodo {
  id: string;
  etiqueta: string;
}

const util = (linea: string) => {
  const t = linea.trim();
  return t !== "" && !t.startsWith("%%");
};

function indiceCabecera(lineas: string[]): number {
  return lineas.findIndex(util);
}

export function esFlowchart(texto: string): boolean {
  const lineas = String(texto ?? "").split("\n");
  const i = indiceCabecera(lineas);
  return i >= 0 && /^(flowchart|graph)(?![\w-])/.test(lineas[i].trim());
}

const PALABRAS = new Set(["subgraph", "end", "direction", "classdef", "class", "style", "click", "linkstyle"]);
const ES_ID = /[\w\u00C0-\uFFFF]/;
const FLECHA = /^(?:[-=]{2,}[>ox]|-{3,}|={3,}|-\.+-?>?|<[-=]{2,}>?)(?:\|(?:"[^"]*"|[^|])*\|)?/;

interface Ficha {
  id: string;
  inicio: number;
  fin: number; // fin del id
  formaIni: number; // -1 si no lleva forma
  formaFin: number;
  etiqueta: string;
}

// Lectura tolerante de una línea: ids, formas con o sin comillas y flechas (con su texto) que se saltan.
function fichas(linea: string): Ficha[] {
  const salida: Ficha[] = [];
  let i = 0;
  const n = linea.length;
  while (i < n) {
    const c = linea[i];
    const flecha = FLECHA.exec(linea.slice(i));
    if (flecha && !ES_ID.test(c)) {
      i += flecha[0].length;
      continue;
    }
    if (!ES_ID.test(c)) {
      i++;
      continue;
    }
    let j = i;
    while (j < n && ES_ID.test(linea[j])) j++;
    const ficha: Ficha = { id: linea.slice(i, j), inicio: i, fin: j, formaIni: -1, formaFin: -1, etiqueta: "" };
    ficha.etiqueta = ficha.id;
    let k = j;
    while (k < n && "[({".includes(linea[k])) k++;
    if (k > j) {
      let m = k;
      let etiqueta: string;
      if (linea[m] === '"') {
        const cierre = linea.indexOf('"', m + 1);
        if (cierre < 0) {
          etiqueta = linea.slice(m + 1);
          m = n;
        } else {
          etiqueta = linea.slice(m + 1, cierre);
          m = cierre + 1;
        }
      } else {
        const ini = m;
        while (m < n && !"])}".includes(linea[m])) m++;
        etiqueta = linea.slice(ini, m).trim();
      }
      while (m < n && "])}".includes(linea[m])) m++;
      ficha.formaIni = j;
      ficha.formaFin = m;
      if (etiqueta !== "") ficha.etiqueta = etiqueta;
      j = m;
    }
    salida.push(ficha);
    i = j;
  }
  return salida;
}

// Líneas del cuerpo del flowchart que declaran nodos (sin cabecera, comentarios ni palabras clave).
function lineasDeNodos(lineas: string[]): number[] {
  const cab = indiceCabecera(lineas);
  const r: number[] = [];
  lineas.forEach((l, i) => {
    if (i <= cab || !util(l)) return;
    const primera = l.trim().split(/[\s;]/)[0].toLowerCase();
    if (PALABRAS.has(primera)) return;
    r.push(i);
  });
  return r;
}

export function listarNodos(texto: string): Nodo[] {
  if (!esFlowchart(texto)) return [];
  const lineas = String(texto).split("\n");
  const vistos = new Map<string, Nodo>();
  for (const i of lineasDeNodos(lineas)) {
    for (const f of fichas(lineas[i])) {
      const previo = vistos.get(f.id);
      if (!previo) vistos.set(f.id, { id: f.id, etiqueta: f.etiqueta });
      else if (previo.etiqueta === previo.id && f.formaIni >= 0) previo.etiqueta = f.etiqueta;
    }
  }
  return [...vistos.values()];
}

export function limpiarEtiqueta(cruda: unknown): string {
  let s = cruda === null || cruda === undefined ? "" : String(cruda);
  s = s.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ");
  s = s.replace(/\s+/g, " ").trim();
  s = s.replace(/%{2,}/g, "%");
  s = Array.from(s).slice(0, MAX_ETIQUETA).join("");
  return s
    .replace(/#/g, "#35;")
    .replace(/"/g, "#quot;")
    .replace(/</g, "#lt;")
    .replace(/>/g, "#gt;")
    .replace(/\|/g, "#124;")
    .replace(/`/g, "'");
}

const sinFinales = (t: string) => t.replace(/\s+$/, "");

export function anadirNodo(texto: string, etiqueta: string): string {
  if (!esFlowchart(texto)) return texto;
  const limpia = limpiarEtiqueta(etiqueta);
  if (limpia === "") return texto;
  const ids = new Set(listarNodos(texto).map((n) => n.id));
  let k = 1;
  while (ids.has(`n${k}`)) k++;
  return `${sinFinales(texto)}\n  n${k}["${limpia}"]`;
}

export function anadirFlecha(texto: string, de: string, a: string, etiqueta?: string): string {
  if (!esFlowchart(texto)) return texto;
  const ids = new Set(listarNodos(texto).map((n) => n.id));
  if (!ids.has(de) || !ids.has(a)) return texto;
  const limpia = limpiarEtiqueta(etiqueta);
  const flecha = limpia === "" ? "-->" : `-->|"${limpia}"|`;
  return `${sinFinales(texto)}\n  ${de} ${flecha} ${a}`;
}

export function cambiarForma(texto: string, id: string, forma: string): string {
  if (!esFlowchart(texto)) return texto;
  const def = FORMAS.find((f) => f.id === forma);
  if (!def) return texto;
  const lineas = String(texto).split("\n");
  const cuerpo = lineasDeNodos(lineas);
  const nueva = (e: string) => `${def.abre}"${e.replace(/"/g, "#quot;").replace(/\|/g, "#124;").replace(/#(?!(?:[A-Za-z][A-Za-z0-9]*|\d+);)/g, "#35;")}"${def.cierra}`;
  let sinForma: { i: number; f: Ficha } | null = null;
  for (const i of cuerpo) {
    for (const f of fichas(lineas[i])) {
      if (f.id !== id) continue;
      if (f.formaIni >= 0) {
        lineas[i] = lineas[i].slice(0, f.formaIni) + nueva(f.etiqueta) + lineas[i].slice(f.formaFin);
        return lineas.join("\n");
      }
      sinForma ??= { i, f };
    }
  }
  if (!sinForma) return texto;
  const { i, f } = sinForma;
  lineas[i] = lineas[i].slice(0, f.fin) + nueva(f.id) + lineas[i].slice(f.fin);
  return lineas.join("\n");
}

// Deshace solo las entidades que escribe `limpiarEtiqueta`, en una sola pasada (para mostrar la etiqueta en los selectores).
const ENTIDADES: Record<string, string> = { "#quot;": '"', "#lt;": "<", "#gt;": ">", "#124;": "|", "#35;": "#" };
export function mostrarEtiqueta(etiqueta: unknown): string {
  return (etiqueta === null || etiqueta === undefined ? "" : String(etiqueta)).replace(/#(?:quot|lt|gt|124|35);/g, (m) => ENTIDADES[m]);
}
