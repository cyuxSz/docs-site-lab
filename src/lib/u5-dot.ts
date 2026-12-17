type NodoDot = { id: string; label: string; group: string; soloPlan?: true };
type AristaDot = { source: string; target: string; label?: string | null; kind: string };
type BloqueDot = { id: string; nodos: NodoDot[] };
type EnlaceDot = { source: string; target: string; cantidad: number; previstas?: number };

// Orden de lectura de las capas conocidas; no supone que haya flechas entre ellas.
const capas = new Map([
  "hardware", "vision", "navegacion", "mision", "control", "visualizacion",
  "simulacion", "externo", "topic", "service",
].map((id, i) => [id, i]));
const comparar = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const compararCapas = (a: string, b: string) =>
  (capas.get(a) ?? capas.size) - (capas.get(b) ?? capas.size) || comparar(a, b);

// Las etiquetas son cadenas DOT, nunca HTML. Un salto de línea se muestra como '\n' en Graphviz.
function entreComillas(texto: string): string {
  const seguro = texto.replace(/\r\n?/g, "\n").replace(/["\\\n\t\p{Cc}]/gu, (c) => {
    if (c === '"' || c === "\\") return "\\" + c;
    if (c === "\n") return "\\n";
    return c === "\t" ? " " : "\uFFFD";
  });
  return '"' + seguro + '"';
}

export function compartenConfiguracion(a?: "a" | "b" | "ambas", b?: "a" | "b" | "ambas") {
  return Boolean(a && b && (a === b || a === "ambas" || b === "ambas"));
}

export function modeloDot(nodos: readonly NodoDot[], aristas: readonly AristaDot[]): {
  bloques: BloqueDot[];
  enlaces: EnlaceDot[];
  dot: string;
} {
  const porCapa = new Map<string, BloqueDot>();
  const porId = new Map<string, string>();
  const ordenados = [...nodos].sort((a, b) =>
    compararCapas(a.group, b.group) || comparar(a.label, b.label) || comparar(a.id, b.id));
  for (const { id, label, group, soloPlan } of ordenados) {
    if (porId.has(id)) continue;
    porId.set(id, group);
    let bloque = porCapa.get(group);
    if (!bloque) {
      bloque = { id: group, nodos: [] };
      porCapa.set(group, bloque);
    }
    bloque.nodos.push(soloPlan ? { id, label, group, soloPlan } : { id, label, group });
  }

  const unicas = new Map<string, AristaDot>();
  const porPar = new Map<string, EnlaceDot>();
  for (const arista of aristas) {
    const { source, target, label, kind } = arista;
    const origen = porId.get(source);
    const destino = porId.get(target);
    if (origen === undefined || destino === undefined) continue;
    // Una tupla evita colisiones por separadores en IDs o etiquetas y distingue null de una etiqueta ausente.
    const clave = JSON.stringify([source, target, kind, label === undefined ? [] : [label]]);
    if (unicas.has(clave)) continue;
    unicas.set(clave, arista);
    if (origen === destino) continue;
    const par = JSON.stringify([origen, destino]);
    const enlace = porPar.get(par);
    const conteo = enlace ?? { source: origen, target: destino, cantidad: 0 };
    if (kind === "plan") conteo.previstas = (conteo.previstas ?? 0) + 1;
    else conteo.cantidad++;
    if (!enlace) porPar.set(par, conteo);
  }

  const bloques = [...porCapa.values()];
  const enlaces = [...porPar.values()].sort((a, b) =>
    compararCapas(a.source, b.source) || compararCapas(a.target, b.target));
  const lineas = ["digraph dependencias {", "  rankdir=LR;"];
  const idsDot = new Map<string, string>();
  bloques.forEach(({ id, nodos }, i) => {
    lineas.push("  subgraph cluster_" + i + " {", "    label=" + entreComillas(id) + ";");
    for (const nodo of nodos) {
      const idDot = "n" + idsDot.size;
      idsDot.set(nodo.id, idDot);
      lineas.push("    " + idDot + " [label=" + entreComillas(nodo.soloPlan ? nodo.label + " (previsto)" : nodo.label) + (nodo.soloPlan ? ", style=dashed" : "") + "];");
    }
    lineas.push("  }");
  });
  for (const [, { source, target, label, kind }] of [...unicas].sort(([a], [b]) => comparar(a, b))) {
    const atributos = ["kind=" + entreComillas(kind)];
    if (kind === "plan") atributos.push("style=dashed", "label=" + entreComillas(label ? label + " (prevista)" : "prevista"));
    else if (label != null) atributos.push("label=" + entreComillas(label));
    lineas.push("  " + idsDot.get(source) + " -> " + idsDot.get(target) + " [" + atributos.join(", ") + "];");
  }
  lineas.push("}");
  return { bloques, enlaces, dot: lineas.join("\n") };
}
