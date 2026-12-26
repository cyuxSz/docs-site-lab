export interface VinculoHwSw {
  nodoRos: string;
  componenteHwId: string;
  nombreHw: string;
  rutaFichaHw: string;
  interfaz: string;
  pinoutResumen: string;
}

export interface IndiceHwSw {
  vinculos: VinculoHwSw[];
  porNodo: ReadonlyMap<string, VinculoHwSw[]>;
  porHw: ReadonlyMap<string, VinculoHwSw[]>;
}

function normalizarClave(valor: string): string {
  return valor.trim().replace(/^\/+/, "").toLocaleLowerCase();
}

export function crearIndiceHwSw(vinculos: VinculoHwSw[]): IndiceHwSw {
  const copia = vinculos.map((vinculo) => ({ ...vinculo }));
  const porNodo = new Map<string, VinculoHwSw[]>();
  const porHw = new Map<string, VinculoHwSw[]>();

  for (const vinculo of copia) {
    const claveNodo = normalizarClave(vinculo.nodoRos);
    const claveHw = normalizarClave(vinculo.componenteHwId);

    const nodos = porNodo.get(claveNodo) ?? [];
    nodos.push(vinculo);
    porNodo.set(claveNodo, nodos);

    const hardware = porHw.get(claveHw) ?? [];
    hardware.push(vinculo);
    porHw.set(claveHw, hardware);
  }

  return { vinculos: copia, porNodo, porHw };
}

export function buscarHwPorNodo(
  indice: IndiceHwSw,
  nodoRos: string,
): VinculoHwSw[] {
  return [...(indice.porNodo.get(normalizarClave(nodoRos)) ?? [])];
}

export function buscarNodosPorHw(
  indice: IndiceHwSw,
  componenteHwId: string,
): string[] {
  const vinculos = indice.porHw.get(normalizarClave(componenteHwId)) ?? [];
  return vinculos.map((vinculo) => vinculo.nodoRos);
}
