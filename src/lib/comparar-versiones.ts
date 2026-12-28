// Comparación de dos versiones de una página de hardware: qué se quitó y qué se añadió, línea por línea. La usan el
// historial («Comparar») y el conflicto entre lo escrito aquí y lo del servidor. Las diferencias llevan signo y texto
// («Quitado», «Añadido»), no solo color, y todo entra al DOM con textContent.
import { calcularDiffLineas, type LineaDiff } from "./editor-diff.ts";

export interface VersionComparable {
  titulo?: string;
  md: string;
}
export type FilaComparacion = { tipo: "igual" | "alta" | "baja"; texto: string } | { tipo: "salto"; lineas: number };
export interface Comparacion {
  filas: FilaComparacion[];
  altas: number;
  bajas: number;
}

// Tope de celdas de la tabla de calcularDiffLineas (memoria): por encima, el tramo distinto se da entero como quitado y añadido.
const MAX_CELDAS = 4_000_000;
const CONTEXTO = 2;
const lineasDe = (t: string): string[] => (t === "" ? [] : t.replace(/(\r\n?|\n)$/, "").split(/\r\n?|\n/));

function diferencias(antes: string[], despues: string[]): Pick<LineaDiff, "tipo" | "texto">[] {
  let ini = 0;
  while (ini < antes.length && ini < despues.length && antes[ini] === despues[ini]) ini++;
  let fin = 0;
  while (fin < antes.length - ini && fin < despues.length - ini && antes[antes.length - 1 - fin] === despues[despues.length - 1 - fin]) fin++;
  const a = antes.slice(ini, antes.length - fin);
  const d = despues.slice(ini, despues.length - fin);
  const igual = (texto: string) => ({ tipo: "igual" as const, texto });
  // Sin tabla si un lado no tiene líneas o es una sola en blanco (calcularDiffLineas la leería como texto vacío).
  const solo = (x: string[]) => x.join("\n") === "";
  const medio =
    solo(a) || solo(d) || a.length * d.length > MAX_CELDAS
      ? [...a.map((texto) => ({ tipo: "baja" as const, texto })), ...d.map((texto) => ({ tipo: "alta" as const, texto }))]
      : calcularDiffLineas(a.join("\n"), d.join("\n")).lineas;
  return [...antes.slice(0, ini).map(igual), ...medio, ...antes.slice(antes.length - fin).map(igual)];
}

// Los tramos iguales largos se resumen y se dejan CONTEXTO líneas alrededor de cada cambio.
export function compararVersiones(antes: VersionComparable, despues: VersionComparable): Comparacion {
  const filas: FilaComparacion[] = [];
  let altas = 0;
  let bajas = 0;
  if (antes.titulo !== undefined && despues.titulo !== undefined && antes.titulo !== despues.titulo) {
    filas.push({ tipo: "baja", texto: `Título: ${antes.titulo}` }, { tipo: "alta", texto: `Título: ${despues.titulo}` });
    altas++;
    bajas++;
  }
  const lineas = diferencias(lineasDe(antes.md), lineasDe(despues.md));
  for (let i = 0; i < lineas.length; ) {
    const l = lineas[i];
    if (l.tipo !== "igual") {
      if (l.tipo === "alta") altas++;
      else bajas++;
      filas.push({ tipo: l.tipo, texto: l.texto });
      i++;
      continue;
    }
    let j = i;
    while (j < lineas.length && lineas[j].tipo === "igual") j++;
    const tramo = lineas.slice(i, j);
    const cabeza = i === 0 ? 0 : CONTEXTO;
    const cola = j === lineas.length ? 0 : CONTEXTO;
    const ocultas = tramo.length - cabeza - cola;
    const poner = (x: typeof tramo) => x.forEach((t) => filas.push({ tipo: "igual", texto: t.texto }));
    if (ocultas <= 1) poner(tramo);
    else {
      poner(tramo.slice(0, cabeza));
      filas.push({ tipo: "salto", lineas: ocultas });
      poner(tramo.slice(tramo.length - cola));
    }
    i = j;
  }
  return { filas, altas, bajas };
}

const cuenta = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;
export function resumenComparacion(c: Pick<Comparacion, "altas" | "bajas">): string {
  if (!c.altas && !c.bajas) return "Las dos versiones dicen lo mismo.";
  return `${cuenta(c.bajas, "línea quitada", "líneas quitadas")} y ${cuenta(c.altas, "línea añadida", "líneas añadidas")}.`;
}

// Pinta la comparación en `destino`. `antes` y `despues` son los nombres de cada versión para la leyenda.
export function pintarDiferencias(destino: HTMLElement, c: Comparacion, nombres: { antes: string; despues: string }): void {
  const doc = destino.ownerDocument;
  const el = (tag: string, clase: string, texto = "") => {
    const n = doc.createElement(tag);
    if (clase) n.className = clase;
    if (texto) n.textContent = texto;
    return n;
  };
  const resumen = el("p", "hw-dif-resumen", resumenComparacion(c));
  if (!c.altas && !c.bajas) {
    destino.replaceChildren(resumen);
    return;
  }
  const leyenda = el("p", "hw-dif-leyenda");
  leyenda.append(el("span", "hw-dif-baja", `− Solo en ${nombres.antes}`), " ", el("span", "hw-dif-alta", `+ Solo en ${nombres.despues}`));
  const lista = el("div", "hw-dif-lineas");
  for (const f of c.filas) {
    if (f.tipo === "salto") {
      lista.append(el("p", "hw-dif-salto", `… ${f.lineas} líneas sin cambios …`));
      continue;
    }
    const linea = el(f.tipo === "alta" ? "ins" : f.tipo === "baja" ? "del" : "div", `hw-dif-linea hw-dif-${f.tipo}`);
    const signo = el("span", "hw-dif-signo", f.tipo === "alta" ? "+" : f.tipo === "baja" ? "−" : " ");
    signo.setAttribute("aria-hidden", "true");
    linea.append(signo);
    if (f.tipo !== "igual") linea.append(el("span", "sr-only", f.tipo === "alta" ? "Añadido: " : "Quitado: "));
    linea.append(el("span", "hw-dif-texto", f.texto));
    lista.append(linea);
  }
  destino.replaceChildren(resumen, leyenda, lista);
}
