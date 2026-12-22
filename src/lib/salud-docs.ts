export interface ConfigSaludDocs {
  habilitado: boolean;
  umbralCommitsRevisar?: number;
  umbralCommitsObsoleta?: number;
}

export interface EntradaSaludSubsistema {
  id: string;
  nombre: string;
  owner: string;
  shaCodigo: string;
  commitsDesdeDoc: number;
}

export type EstadoSaludDocs =
  | "al-dia"
  | "revisar"
  | "desactualizada"
  | "desactivado";

export interface ResultadoSaludSubsistema {
  visible: boolean;
  estado: EstadoSaludDocs;
  etiqueta: string;
}

export function evaluarSaludSubsistema(
  entrada: EntradaSaludSubsistema,
  config: ConfigSaludDocs,
): ResultadoSaludSubsistema {
  if (!config.habilitado) {
    return {
      visible: false,
      estado: "desactivado",
      etiqueta: "",
    };
  }

  const umbralRevisar = Math.max(0, config.umbralCommitsRevisar ?? 1);
  const umbralObsoleta = Math.max(
    umbralRevisar,
    config.umbralCommitsObsoleta ?? 5,
  );
  const commits = Math.max(0, entrada.commitsDesdeDoc);

  if (commits >= umbralObsoleta) {
    return {
      visible: true,
      estado: "desactualizada",
      etiqueta: "Desactualizada",
    };
  }

  if (commits >= umbralRevisar) {
    return {
      visible: true,
      estado: "revisar",
      etiqueta: "Revisar",
    };
  }

  return {
    visible: true,
    estado: "al-dia",
    etiqueta: "Al día",
  };
}
