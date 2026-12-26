export type TipoLineaDiff = "igual" | "alta" | "baja";

export interface LineaDiff {
  tipo: TipoLineaDiff;
  texto: string;
  lineaAntes?: number;
  lineaDespues?: number;
}

export interface ResultadoDiffLineas {
  lineas: LineaDiff[];
  altas: number;
  bajas: number;
  sinCambios: boolean;
}

function separarLineas(texto: string): string[] {
  return texto.length === 0 ? [] : texto.split(/\r\n?|\n/);
}

export function calcularDiffLineas(
  antes: string,
  despues: string,
): ResultadoDiffLineas {
  const lineasAntes = separarLineas(antes);
  const lineasDespues = separarLineas(despues);
  const filas = lineasAntes.length + 1;
  const columnas = lineasDespues.length + 1;
  const lcs = Array.from({ length: filas }, () =>
    Array<number>(columnas).fill(0),
  );

  for (let i = lineasAntes.length - 1; i >= 0; i -= 1) {
    for (let j = lineasDespues.length - 1; j >= 0; j -= 1) {
      lcs[i][j] =
        lineasAntes[i] === lineasDespues[j]
          ? lcs[i + 1][j + 1] + 1
          : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }

  const lineas: LineaDiff[] = [];
  let i = 0;
  let j = 0;
  let altas = 0;
  let bajas = 0;

  while (i < lineasAntes.length || j < lineasDespues.length) {
    if (
      i < lineasAntes.length &&
      j < lineasDespues.length &&
      lineasAntes[i] === lineasDespues[j]
    ) {
      lineas.push({
        tipo: "igual",
        texto: lineasAntes[i],
        lineaAntes: i + 1,
        lineaDespues: j + 1,
      });
      i += 1;
      j += 1;
    } else if (
      i < lineasAntes.length &&
      (j >= lineasDespues.length || lcs[i + 1][j] >= lcs[i][j + 1])
    ) {
      lineas.push({
        tipo: "baja",
        texto: lineasAntes[i],
        lineaAntes: i + 1,
      });
      bajas += 1;
      i += 1;
    } else {
      lineas.push({
        tipo: "alta",
        texto: lineasDespues[j],
        lineaDespues: j + 1,
      });
      altas += 1;
      j += 1;
    }
  }

  return {
    lineas,
    altas,
    bajas,
    sinCambios: altas === 0 && bajas === 0,
  };
}

export interface ResultadoConflictoSha {
  conflicto: boolean;
  borradorConservado: string;
  mensaje: string;
}

export function verificarConflictoSha(
  shaBase: string,
  shaRemoto: string,
  borrador: string,
): ResultadoConflictoSha {
  if (shaBase === shaRemoto) {
    return {
      conflicto: false,
      borradorConservado: borrador,
      mensaje: "El documento remoto coincide con la base del borrador.",
    };
  }

  return {
    conflicto: true,
    borradorConservado: borrador,
    mensaje:
      "Conflicto detectado: el SHA remoto cambió. El borrador local se conserva íntegramente.",
  };
}
