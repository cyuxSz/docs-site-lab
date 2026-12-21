// Abre la IA instalada en el equipo dentro del repositorio, con sus permisos normales.
import { join } from "node:path";
import { elegir } from "./consola.mjs";

const IAS = [
  { programa: "claude", nombre: "Claude Code" },
  { programa: "codex", nombre: "Codex" },
];

// Textos fijos: los datos que escribe la persona van en los archivos del kit, nunca en la línea de comandos.
export const TAREAS = {
  crear: {
    guia: "PROMPT-WIKI.md",
    instruccion: "Genera la wiki de este repositorio. Lee PROMPT-WIKI.md y sigue todos sus pasos.",
  },
  actualizar: {
    guia: ".claude/skills/actualizar-docs/SKILL.md",
    instruccion: "Actualiza la wiki de este repositorio con la skill actualizar-docs. Lee .claude/skills/actualizar-docs/SKILL.md y sigue todos sus pasos en modo actualizar.",
  },
};

export async function trabajarConIa(ctx, raiz, tarea) {
  const { guia, instruccion } = TAREAS[tarea];
  const instaladas = IAS.map((ia) => ({ ...ia, ruta: ctx.buscar(ia.programa) })).filter((ia) => ia.ruta);
  if (!instaladas.length) ctx.decir("\nNo se encontró Claude Code ni Codex en este equipo.");
  const ia = instaladas.length
    ? await elegir(ctx, "\n¿Qué IA escribe la wiki?", [
        ...instaladas.map((x) => ({ texto: x.nombre, valor: x })),
        { texto: "Ninguna (lo hago yo)", valor: null },
      ])
    : null;

  if (!ia) {
    ctx.decir(`\nPara escribir la wiki con otra IA:\n  1. Abre ${join(raiz, guia)}\n  2. Pega su contenido en tu IA, abierta en la carpeta de este repositorio.\n  3. Cuando termine, corre «vanttec-wiki revisar».`);
    return;
  }
  ctx.decir(`\nSe abre ${ia.nombre}. Cuando termine, ciérrala y aquí se revisa la wiki.`);
  const codigo = await ctx.abrir(ia.ruta, [instruccion], { cwd: raiz });
  if (codigo !== 0) ctx.decir(`${ia.nombre} se cerró antes de terminar o con un error. La wiki puede estar incompleta.`);
  ctx.hecho.push(`${ia.nombre} trabajó en el repositorio`);
}
