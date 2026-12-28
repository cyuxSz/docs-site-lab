export const TONOS_BLOQUES = {
  neutro: "Neutro",
  azul: "Azul",
  turquesa: "Turquesa",
  ambar: "\u00c1mbar",
} as const;

export type BloqueBorrador = {
  id: string;
  titulo: string;
  texto: string;
  tono: keyof typeof TONOS_BLOQUES;
  enfasis: boolean;
  ancho: "normal" | "ancho";
};

export const MAX_BLOQUES = 50;
export const MAX_TITULO_BLOQUE = 120;
export const MAX_TEXTO_BLOQUE = 12000;

function propio(objeto: object, clave: PropertyKey): unknown {
  return Object.getOwnPropertyDescriptor(objeto, clave)?.value;
}

function recortar(valor: unknown, maximo: number): string {
  return typeof valor === "string"
    ? valor.slice(0, maximo).replace(/[\uD800-\uDBFF]$/, "")
    : "";
}

/** Valida un borrador ya parseado sin leer campos heredados o accesores. */
export function leerBloques(valor: unknown): BloqueBorrador[] {
  if (!Array.isArray(valor)) return [];
  const salida: BloqueBorrador[] = [];
  const ids = new Set<string>();

  for (let i = 0; i < Math.min(valor.length, MAX_BLOQUES * 4) && salida.length < MAX_BLOQUES; i++) {
    const bloque = propio(valor, i);
    if (!bloque || typeof bloque !== "object" || Array.isArray(bloque)) continue;
    const id = propio(bloque, "id");
    if (typeof id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(id) || ids.has(id)) continue;

    const tono = propio(bloque, "tono");
    ids.add(id);
    salida.push({
      id,
      titulo: recortar(propio(bloque, "titulo"), MAX_TITULO_BLOQUE),
      texto: recortar(propio(bloque, "texto"), MAX_TEXTO_BLOQUE),
      tono: typeof tono === "string" && Object.hasOwn(TONOS_BLOQUES, tono)
        ? tono as BloqueBorrador["tono"] : "neutro",
      enfasis: propio(bloque, "enfasis") === true,
      ancho: propio(bloque, "ancho") === "ancho" ? "ancho" : "normal",
    });
  }
  return salida;
}

/** Devuelve una lista nueva; no cambia el orden original ni los objetos. */
export function moverBloque(bloques: readonly BloqueBorrador[], id: string, paso: -1 | 1): BloqueBorrador[] {
  const salida = [...bloques];
  if (paso !== -1 && paso !== 1) return salida;
  const origen = salida.findIndex((bloque) => bloque.id === id);
  const destino = origen + paso;
  if (origen >= 0 && destino >= 0 && destino < salida.length) {
    [salida[origen], salida[destino]] = [salida[destino], salida[origen]];
  }
  return salida;
}
