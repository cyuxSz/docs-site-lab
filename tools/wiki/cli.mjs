// Menú, subcomandos y salida del comando vanttec-wiki.
import { redactarSecretos } from "../kit-proyecto.mjs";
import { Cancelado, elegir } from "./consola.mjs";
import { actualizar, crear } from "./crear.mjs";
import { revisar } from "./revisar.mjs";
import { ver } from "./ver.mjs";

const ACCIONES = { crear, actualizar, revisar, ver };

const AYUDA = `vanttec-wiki: la wiki de tu proyecto, desde la carpeta de su clon.

Uso:
  vanttec-wiki               Abre el menú.
  vanttec-wiki crear         Copia el kit y abre tu IA para escribir la wiki.
  vanttec-wiki actualizar    Abre tu IA para poner la wiki al día con el código.
  vanttec-wiki revisar       Busca citas rotas, frontmatter inválido, enlaces rotos e ideas que faltan.
  vanttec-wiki ver           Muestra la wiki en tu equipo, con los cambios sin commit.
  vanttec-wiki --ayuda       Muestra esta ayuda.

No hace commits ni sube nada sin preguntar.`;

const menu = (ctx) =>
  elegir(ctx, "¿Qué quieres hacer con la wiki de este proyecto?", [
    { texto: "Crear", valor: "crear" },
    { texto: "Actualizar", valor: "actualizar" },
    { texto: "Revisar", valor: "revisar" },
    { texto: "Ver", valor: "ver" },
  ]);

function contarLoHecho(ctx) {
  ctx.decir(ctx.hecho.length ? `Quedó hecho:\n${ctx.hecho.map((h) => `  - ${h}`).join("\n")}` : "No se cambió nada.");
}

function despedirse(ctx) {
  ctx.decir("\nCancelado.");
  contarLoHecho(ctx);
  return 130;
}

// Ctrl+C fuera de una pregunta. Si hay otro programa abierto, se espera a que termine él primero.
export function interrumpir(ctx, senal) {
  if (ctx.alCancelar) return ctx.alCancelar(senal);
  process.exit(despedirse(ctx));
}

// Devuelve el código de salida: 0 bien, 1 error, 2 mal uso, 130 cancelado.
export async function main(argv, ctx) {
  if (argv.some((a) => ["--ayuda", "--help", "-h"].includes(a))) {
    ctx.decir(AYUDA);
    return 0;
  }
  if (argv.length > 1 || (argv.length && !Object.hasOwn(ACCIONES, argv[0]))) {
    ctx.decir(`No se entiende «${redactarSecretos(argv.join(" "))}».\n\n${AYUDA}`);
    return 2;
  }
  if (!argv.length && !ctx.interactivo) {
    ctx.decir(AYUDA);
    return 2;
  }
  try {
    return await ACCIONES[argv[0] ?? (await menu(ctx))](ctx);
  } catch (err) {
    if (err instanceof Cancelado) return despedirse(ctx);
    ctx.decir(`\nError: ${redactarSecretos(err.message)}`);
    if (ctx.hecho.length) contarLoHecho(ctx);
    return 1;
  }
}
