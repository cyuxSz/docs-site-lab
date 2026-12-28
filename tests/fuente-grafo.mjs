// Texto de las piezas del grafo, para las pruebas que comprueban su cableado leyendo el código.
import { readFileSync } from "node:fs";

const PIEZAS = [
  "components/RoboticsGraph.tsx",
  "components/BuscadorGrafo.tsx",
  "components/ComboNodo.tsx",
  "components/DetalleNodo.tsx",
  "components/MenuGrafo.tsx",
  "components/PanelesGrafo.tsx",
  "components/RecorridoGrafo.tsx",
  "components/RamaGrafo.tsx",
  "components/LeyendaGrafo.tsx",
  "components/MapaDependencias.tsx",
  "components/VistasGrafo.tsx",
  "lib/grafo-dibujo.ts",
  "lib/grafo-url.ts",
  "lib/grafo-visibles.ts",
];

export const FUENTE_GRAFO = PIEZAS.map((f) => readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8")).join("\n");
