export interface SeccionTdr {
  titulo: string;
  markdown: string;
  diagramasMermaid?: string[];
}

export interface NodoRosResumen {
  nombre: string;
  paquete: string;
  estado: string;
}

export interface EntradaCompilacionTdr {
  proyecto: string;
  version: string;
  fechaIso: string;
  secciones: SeccionTdr[];
  nodosRos: NodoRosResumen[];
}

export interface ResultadoCompilacionTdr {
  markdown: string;
  totalSecciones: number;
  totalDiagramas: number;
  totalNodos: number;
}

function escaparTabla(valor: string): string {
  return valor.replace(/[\\|]/g, "\\$&").replace(/\r?\n/g, " ");
}

function crearAncla(titulo: string): string {
  return titulo
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-");
}

// Un id por sección, también con títulos repetidos o sin caracteres aptos para un ancla.
function crearAnclas(secciones: readonly SeccionTdr[]): string[] {
  const usadas = new Set<string>();
  return secciones.map(({ titulo }) => {
    const base = crearAncla(titulo) || "seccion";
    let ancla = base;
    for (let n = 2; usadas.has(ancla); n += 1) ancla = `${base}-${n}`;
    usadas.add(ancla);
    return ancla;
  });
}

export function compilarManualTdr(
  entrada: EntradaCompilacionTdr,
): ResultadoCompilacionTdr {
  const totalDiagramas = entrada.secciones.reduce(
    (total, seccion) => total + (seccion.diagramasMermaid?.length ?? 0),
    0,
  );

  const anclas = crearAnclas(entrada.secciones);

  const partes: string[] = [
    `# Manual TDR — ${entrada.proyecto}`,
    "",
    `**Versión:** ${entrada.version}`,
    `**Fecha:** ${entrada.fechaIso}`,
    "",
    "## Índice",
    "",
  ];

  if (entrada.secciones.length === 0) {
    partes.push("_Sin secciones._", "");
  } else {
    for (const [indice, seccion] of entrada.secciones.entries()) {
      partes.push(`- [${seccion.titulo}](#${anclas[indice]})`);
    }
    partes.push("");
  }

  for (const [indice, seccion] of entrada.secciones.entries()) {
    partes.push(`<a id="${anclas[indice]}"></a>`, "", `## ${seccion.titulo}`, "");
    if (seccion.markdown.trim().length > 0) {
      partes.push(seccion.markdown.trim(), "");
    }

    for (const diagrama of seccion.diagramasMermaid ?? []) {
      partes.push("```mermaid", diagrama.trim(), "```", "");
    }
  }

  partes.push("## Inventario de nodos ROS 2", "");
  if (entrada.nodosRos.length === 0) {
    partes.push("_Sin nodos registrados._", "");
  } else {
    partes.push(
      "| Nombre | Paquete | Estado |",
      "| --- | --- | --- |",
      ...entrada.nodosRos.map(
        (nodo) =>
          `| ${escaparTabla(nodo.nombre)} | ${escaparTabla(
            nodo.paquete,
          )} | ${escaparTabla(nodo.estado)} |`,
      ),
      "",
    );
  }

  return {
    markdown: `${partes.join("\n").trimEnd()}\n`,
    totalSecciones: entrada.secciones.length,
    totalDiagramas,
    totalNodos: entrada.nodosRos.length,
  };
}
