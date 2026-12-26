export type RolPortal = "lector" | "hardware" | "wiki" | "admin";

export type AccionPortal =
  | "leer"
  | "editar-hardware"
  | "proponer-pr-wiki"
  | "aprobar-revision"
  | "publicar-cloudflare";

const PERMISOS: Readonly<Record<RolPortal, readonly AccionPortal[]>> = {
  lector: ["leer"],
  hardware: ["leer", "editar-hardware"],
  wiki: ["leer", "proponer-pr-wiki", "aprobar-revision"],
  admin: [
    "leer",
    "editar-hardware",
    "proponer-pr-wiki",
    "aprobar-revision",
    "publicar-cloudflare",
  ],
};

export function puedeEjecutarAccion(
  rol: RolPortal,
  accion: AccionPortal,
): boolean {
  return PERMISOS[rol].includes(accion);
}

export interface ValidarEnvioPrWikiInput {
  rol: RolPortal;
  shaBase: string;
  shaActual: string;
  tieneBorrador: boolean;
}

export interface ValidarEnvioPrWikiResultado {
  permitido: boolean;
  motivo: string;
  conservarBorrador: boolean;
}

export function validarEnvioPrWiki({
  rol,
  shaBase,
  shaActual,
  tieneBorrador,
}: ValidarEnvioPrWikiInput): ValidarEnvioPrWikiResultado {
  if (!puedeEjecutarAccion(rol, "proponer-pr-wiki")) {
    return {
      permitido: false,
      motivo: "El rol no puede proponer un PR de wiki.",
      conservarBorrador: tieneBorrador,
    };
  }

  if (!tieneBorrador) {
    return {
      permitido: false,
      motivo: "No existe un borrador local para enviar.",
      conservarBorrador: false,
    };
  }

  const base = shaBase.trim();
  const actual = shaActual.trim();

  if (!base || !actual || base !== actual) {
    return {
      permitido: false,
      motivo: "El SHA base está obsoleto o no coincide con el actual.",
      conservarBorrador: true,
    };
  }

  return {
    permitido: true,
    motivo: "El borrador puede enviarse como PR de wiki.",
    conservarBorrador: false,
  };
}
