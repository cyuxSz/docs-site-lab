// Preguntas en la terminal. Enter usa el valor propuesto; Ctrl+C cancela.
import { createInterface } from "node:readline";

export class Cancelado extends Error {}

export function preguntarEnTerminal(texto) {
  return new Promise((resolver, rechazar) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    let respondido = false;
    rl.on("SIGINT", () => rl.close());
    // Se cierra sin respuesta con Ctrl+C o Ctrl+D.
    rl.on("close", () => respondido || rechazar(new Cancelado()));
    rl.question(texto, (respuesta) => {
      respondido = true;
      rl.close();
      resolver(respuesta);
    });
  });
}

// Pregunta hasta que `validar` acepta la respuesta. `validar` devuelve el valor limpio o lanza un error.
export async function pedir(ctx, texto, propuesta, validar) {
  for (;;) {
    const respuesta = (await ctx.preguntar(`${texto}${propuesta ? ` [${propuesta}]` : ""}: `)).trim();
    try {
      return validar(respuesta || propuesta);
    } catch (err) {
      ctx.decir(`  ${err.message}`);
    }
  }
}

// Muestra una lista numerada y devuelve el `valor` de la opción elegida.
export async function elegir(ctx, titulo, opciones) {
  ctx.decir(titulo);
  opciones.forEach((o, i) => ctx.decir(`  ${i + 1}. ${o.texto}`));
  return pedir(ctx, "Escribe el número", "1", (respuesta) => {
    const opcion = /^\d+$/.test(respuesta) ? opciones[Number(respuesta) - 1] : undefined;
    if (!opcion) throw new Error(`Escribe un número del 1 al ${opciones.length}.`);
    return opcion.valor;
  });
}

// Sí o no; Enter es «No».
export async function confirmar(ctx, texto) {
  const respuesta = await ctx.preguntar(`${texto} [s/N]: `);
  return /^s[ií]?$/i.test(respuesta.trim());
}
