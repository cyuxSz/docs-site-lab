// Todo lo que vanttec-wiki usa del exterior: la terminal, los programas instalados y el directorio actual.
// Las pruebas pasan aquí sus versiones simuladas.
import { spawn, spawnSync } from "node:child_process";
import { ejecutarComandoPorDefecto } from "../kit-proyecto.mjs";
import { preguntarEnTerminal } from "./consola.mjs";
import { buscarEnPath, comandoPara } from "./programas.mjs";

export function crearContexto(cambios = {}) {
  const ctx = {
    cwd: process.cwd(),
    env: process.env,
    plataforma: process.platform,
    interactivo: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    decir: (texto = "") => console.log(texto),
    preguntar: preguntarEnTerminal,
    // git y gh: devuelve la salida y lanza un error si el programa falla.
    ejecutar: ejecutarComandoPorDefecto,
    // Ruta completa de un programa del PATH, o null.
    buscar: (nombre) => buscarEnPath(nombre, ctx),
    // Corre un programa y devuelve { status, stdout, stderr } aunque falle.
    correr: (ruta, args, opciones = {}) => {
      const c = comandoPara(ruta, args, ctx);
      return spawnSync(c.archivo, c.args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...c.opciones, ...opciones });
    },
    // Abre un programa que usa esta misma terminal y espera a que se cierre.
    abrir: (ruta, args, { cwd }) => abrirEnTerminal(ctx, ruta, args, cwd),
    // Lo ya terminado, para contarlo si la persona cancela.
    hecho: [],
    // Qué hacer con Ctrl+C mientras hay otro programa abierto; null: salir.
    alCancelar: null,
    ...cambios,
  };
  return ctx;
}

function abrirEnTerminal(ctx, ruta, args, cwd) {
  return new Promise((resolver, rechazar) => {
    const c = comandoPara(ruta, args, ctx);
    const hijo = spawn(c.archivo, c.args, { cwd, stdio: "inherit", ...c.opciones });
    // Ctrl+C le llega también al programa abierto: él decide qué hacer y aquí se espera a que termine.
    ctx.alCancelar = (senal) => senal !== "SIGINT" && hijo.kill(senal);
    hijo.once("error", (err) => {
      ctx.alCancelar = null;
      rechazar(new Error(`No se pudo abrir ${ruta}: ${err.message}`));
    });
    hijo.once("close", (codigo) => {
      ctx.alCancelar = null;
      resolver(codigo);
    });
  });
}
