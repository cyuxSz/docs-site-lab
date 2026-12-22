// Todo lo que vanttec-wiki usa del exterior: la terminal, los programas instalados y el directorio actual.
// Las pruebas pasan aquí sus versiones simuladas.
import { spawn, spawnSync } from "node:child_process";
import { ejecutarComandoPorDefecto } from "../kit-proyecto.mjs";
import { Cancelado, preguntarEnTerminal } from "./consola.mjs";
import { buscarEnPath, comandoPara } from "./programas.mjs";

// Cómo termina un programa cerrado con Ctrl+C (130 en Unix, 0xC000013A en Windows) o con una señal de cierre.
const FIN_POR_CANCELACION = new Set([130, 0xc000013a, "SIGINT", "SIGTERM", "SIGHUP"]);

export function crearContexto(cambios = {}) {
  const ctx = {
    cwd: process.cwd(),
    // Con esa variable, Windows no busca los programas en la carpeta actual: es el repositorio, y su contenido no es
    // de confianza (podría traer un git.exe o un node.exe).
    env: { ...process.env, NoDefaultCurrentDirectoryInExePath: "1" },
    plataforma: process.platform,
    interactivo: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    decir: (texto = "") => console.log(texto),
    preguntar: preguntarEnTerminal,
    // git y gh, siempre por su ruta completa: devuelve la salida y lanza un error si el programa falla.
    ejecutar: (programa, args, opciones) => ejecutarComandoPorDefecto(rutaCompleta(ctx, programa), args, { ...opciones, env: ctx.env }),
    // Ruta completa de un programa del PATH, o null.
    buscar: (nombre) => buscarEnPath(nombre, ctx),
    // Corre un programa y devuelve { status, stdout, stderr } aunque falle.
    correr: (ruta, args, opciones = {}) => {
      const c = comandoPara(ruta, args, ctx);
      return spawnSync(c.archivo, c.args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, env: ctx.env, ...c.opciones, ...opciones });
    },
    // Abre un programa que usa esta misma terminal y espera a que se cierre. Lanza Cancelado si se cerró con Ctrl+C.
    abrir: (ruta, args, { cwd }) => abrirEnTerminal(ctx, ruta, args, cwd),
    // Lo ya terminado, para contarlo si la persona cancela.
    hecho: [],
    // Qué hacer con Ctrl+C mientras hay otro programa abierto; null: salir.
    alCancelar: null,
    ...cambios,
  };
  return ctx;
}

// Solo .exe en Windows: un .cmd no se puede abrir sin cmd.exe.
function rutaCompleta(ctx, programa) {
  const ruta = buscarEnPath(programa, { ...ctx, extensiones: [".exe"] });
  if (!ruta) throw new Error(`No se encontró '${programa}' en el sistema. Instálalo y verifica tu PATH.`);
  return ruta;
}

function abrirEnTerminal(ctx, ruta, args, cwd) {
  return new Promise((resolver, rechazar) => {
    const c = comandoPara(ruta, args, ctx);
    const hijo = spawn(c.archivo, c.args, { cwd, env: ctx.env, stdio: "inherit", ...c.opciones });
    let cancelado = false;
    // Ctrl+C le llega también al programa abierto: aquí solo se anota y se espera a que termine.
    ctx.alCancelar = (senal) => {
      cancelado = true;
      if (senal !== "SIGINT") hijo.kill(senal);
    };
    hijo.once("error", (err) => {
      ctx.alCancelar = null;
      rechazar(new Error(`No se pudo abrir ${ruta}: ${err.message}`));
    });
    hijo.once("close", (codigo, senal) => {
      ctx.alCancelar = null;
      if (cancelado || FIN_POR_CANCELACION.has(senal ?? codigo)) rechazar(new Cancelado());
      else resolver(codigo);
    });
  });
}
