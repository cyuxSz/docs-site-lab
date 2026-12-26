// ¿Siguen corriendo solas la publicación diaria y las copias de seguridad? Lógica pura del aviso para administradores.
// La publicación se mide con la fecha del build que se está viendo; las copias, con la que apunta cada workflow al terminar bien.

export type Tarea = { nombre: string; texto: string; atrasada: boolean };
export type Fechas = { construido?: unknown; base?: unknown; archivos?: unknown };

const DIA = 864e5;
// Con margen: la publicación es diaria y las copias, semanales.
const TAREAS = [
  { clave: "construido", nombre: "Publicación", dias: 3, nunca: "No se sabe cuándo se publicó por última vez." },
  { clave: "base", nombre: "Copia de la base", dias: 10, nunca: "Todavía no hay ninguna copia guardada." },
  { clave: "archivos", nombre: "Copia de los archivos", dias: 10, nunca: "Todavía no hay ninguna copia guardada." },
] as const;

function hace(ms: number): string {
  const dias = Math.floor(ms / DIA);
  return dias < 1 ? "hace menos de un día" : dias === 1 ? "hace 1 día" : `hace ${dias} días`;
}

export function revisarTareas(fechas: Fechas, ahora = Date.now()): Tarea[] {
  return TAREAS.map(({ clave, nombre, dias, nunca }) => {
    const valor = fechas[clave];
    const ms = typeof valor === "string" ? Date.parse(valor) : NaN;
    if (!Number.isFinite(ms)) return { nombre, texto: nunca, atrasada: true };
    // Un reloj atrasado puede dejar la fecha en el futuro: cuenta como recién hecha.
    const pasado = Math.max(0, ahora - ms);
    const atrasada = pasado > dias * DIA;
    return { nombre, texto: `La última fue ${hace(pasado)}.${atrasada ? ` Debería haber una cada ${dias === 3 ? "día" : "semana"}.` : ""}`, atrasada };
  });
}
