export interface ConfigModoCampo {
  habilitado: boolean;
  altoContraste: boolean;
}

export interface TokensTema {
  fondo: string;
  texto: string;
  acento: string;
  borde: string;
}

export const TOKENS_MODO_CAMPO: Readonly<TokensTema> = Object.freeze({
  fondo: "#ffffff",
  texto: "#09090b",
  acento: "#0044cc",
  borde: "#111827",
});

export const TOKENS_ESTANDAR: Readonly<TokensTema> = Object.freeze({
  fondo: "#f4f4f5",
  texto: "#27272a",
  acento: "#2563eb",
  borde: "#d4d4d8",
});

export function obtenerTokensTemaCampo(
  config: ConfigModoCampo,
): Readonly<TokensTema> {
  return config.habilitado ? TOKENS_MODO_CAMPO : TOKENS_ESTANDAR;
}

export type EstadoPaqueteOffline =
  | "fresco"
  | "envejecido"
  | "desactualizado";

export interface EvaluacionPaqueteOffline {
  proyecto: string;
  sha: string;
  actualizadoIso: string;
  ahoraIso: string;
  horasDesdeActualizacion: number;
  estado: EstadoPaqueteOffline;
  manifiesto: ManifiestoOffline;
}

export interface DatosPaqueteOffline {
  proyecto: string;
  sha: string;
  actualizadoIso: string;
}

export interface ManifiestoOffline extends DatosPaqueteOffline {
  estado: EstadoPaqueteOffline;
  archivo: string;
  descarga: {
    modo: "1-clic";
    archivo: string;
    sha256: string;
  };
}

function crearNombreArchivo(proyecto: string): string {
  const slug = proyecto
    .trim()
    .toLocaleLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return `${slug || "proyecto"}.offline.zip`;
}

export function construirManifiestoOffline(
  paquete: DatosPaqueteOffline,
  estado: EstadoPaqueteOffline = "fresco",
): ManifiestoOffline {
  const archivo = crearNombreArchivo(paquete.proyecto);

  return {
    ...paquete,
    estado,
    archivo,
    descarga: {
      modo: "1-clic",
      archivo,
      sha256: paquete.sha,
    },
  };
}

export function evaluarPaqueteOffline({
  proyecto,
  sha,
  actualizadoIso,
  ahoraIso,
  maxHorasFrescura = 72,
}: {
  proyecto: string;
  sha: string;
  actualizadoIso: string;
  ahoraIso: string;
  maxHorasFrescura?: number;
}): EvaluacionPaqueteOffline {
  const maximo = Number.isFinite(maxHorasFrescura) && maxHorasFrescura > 0
    ? maxHorasFrescura
    : 72;

  const actualizado = Date.parse(actualizadoIso);
  const ahora = Date.parse(ahoraIso);
  const fechasValidas = Number.isFinite(actualizado) && Number.isFinite(ahora);
  const horasDesdeActualizacion = fechasValidas
    ? Math.max(0, (ahora - actualizado) / 3_600_000)
    : Number.POSITIVE_INFINITY;

  let estado: EstadoPaqueteOffline;

  if (horasDesdeActualizacion <= maximo) {
    estado = "fresco";
  } else if (horasDesdeActualizacion <= maximo * 2) {
    estado = "envejecido";
  } else {
    estado = "desactualizado";
  }

  const paquete = { proyecto, sha, actualizadoIso };

  return {
    ...paquete,
    ahoraIso,
    horasDesdeActualizacion,
    estado,
    manifiesto: construirManifiestoOffline(paquete, estado),
  };
}
