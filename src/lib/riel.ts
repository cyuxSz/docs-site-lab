// Lógica pura del riel lateral, datos de cuenta en Ajustes y selector de filtro visual.
// Sin enums ni sintaxis no borrable: los tests de Node importan este archivo directamente.

export interface ProyectoRiel {
  id: string;
  name?: string;
  software?: boolean;
  disciplinas?: { id: string; etiqueta: string; href: string }[];
}

export interface ItemRiel {
  id: string;
  etiqueta: string;
  href: string;
  actual: boolean;
}

export function itemsRiel(project: ProyectoRiel | undefined, current: string | undefined, pathname: string): ItemRiel[] {
  if (!project) {
    return [{ id: "inicio", etiqueta: "Inicio", href: "/", actual: pathname === "/" }];
  }
  const panel = project.name?.split(" · ")[0].trim() || project.id.toUpperCase();
  const items: ItemRiel[] = [
    { id: "inicio", etiqueta: "Inicio", href: "/", actual: pathname === "/" },
    { id: "panel", etiqueta: `Panel ${panel}`, href: `/${project.id}/`, actual: current === "caratula" },
  ];
  if (project.software !== false) {
    items.push({
      id: "software",
      etiqueta: "Software",
      href: `/${project.id}/software/`,
      actual: current === "resumen" || current === "wiki" || current === "grafo",
    });
  }
  for (const d of project.disciplinas ?? []) {
    items.push({ id: d.id, etiqueta: d.etiqueta, href: d.href, actual: current === d.id });
  }
  return items;
}

export interface Cuenta {
  nombre: string;
  rol: "Administrador" | "Miembro";
  iniciales: string;
}

export function cuentaDe(me: unknown): Cuenta | null {
  if (!me || typeof me !== "object") return null;
  const { login, admin } = me as { login?: unknown; admin?: unknown };
  if (typeof login !== "string" || login.length === 0) return null;
  return {
    nombre: `@${login}`,
    rol: admin === true ? "Administrador" : "Miembro",
    iniciales: login.slice(0, 2).toUpperCase(),
  };
}

type DocLike = { querySelector(sel: string): Element | null } | null | undefined;

export function pintarCuenta(doc: DocLike, me: unknown): void {
  try {
    if (!doc || typeof doc.querySelector !== "function") return;
    const cuenta = cuentaDe(me);
    const ini = doc.querySelector("[data-cuenta-iniciales]");
    if (ini) ini.textContent = cuenta ? cuenta.iniciales : "";
    const rol = doc.querySelector("[data-cuenta-rol]");
    if (rol) rol.textContent = cuenta ? cuenta.rol : "";
  } catch {}
}
