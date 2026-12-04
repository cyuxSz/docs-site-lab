// Lanzar la app del sistema para abrir un archivo: sin shell, separada, con un entorno sin el token.
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { posix, win32 } from "node:path";
import { ErrorCli } from "./api.mjs";

const VAR_ABRIR = "VANTTEC_DIBUJO_ABRIR";
const TOKEN_EN_TEXTO = /vt[ds]_[A-Za-z0-9_-]{8,}/;

const modulo = (plataforma) => (plataforma === "win32" ? win32 : posix);

// Valor de una variable de entorno; en Windows la clave no distingue mayúsculas.
export function variable(env, nombre, plataforma) {
  if (Object.hasOwn(env, nombre)) return env[nombre];
  if (plataforma === "win32") {
    const k = Object.keys(env).find((c) => c.toUpperCase() === nombre.toUpperCase());
    if (k !== undefined) return env[k];
  }
  return undefined;
}

// -> { archivo, args } o null (no abrir nada). `ruta` tiene que ser absoluta.
export function comandoAbrir({ plataforma, env = {}, ruta, execPath = process.execPath }) {
  const m = modulo(plataforma);
  if (typeof ruta !== "string" || !m.isAbsolute(ruta)) throw new Error("La ruta del archivo a abrir tiene que ser absoluta.");
  const valor = variable(env, VAR_ABRIR, plataforma);
  if (valor !== undefined && valor !== "") {
    if (valor === "ninguno") return null;
    if (!m.isAbsolute(valor)) throw new ErrorCli(`${VAR_ABRIR} tiene que ser «ninguno» o una ruta absoluta a un programa o a un script .mjs.`);
    if (/\.mjs$/i.test(valor)) return { archivo: execPath, args: [valor, ruta] };
    return { archivo: valor, args: [ruta] };
  }
  if (plataforma === "win32") {
    const raiz = variable(env, "SystemRoot", plataforma);
    return { archivo: raiz && win32.isAbsolute(raiz) ? win32.join(raiz, "explorer.exe") : "explorer.exe", args: [ruta] };
  }
  return { archivo: plataforma === "darwin" ? "open" : "xdg-open", args: [ruta] };
}

// Copia del entorno sin VANTTEC_DIBUJO_TOKEN ni variables cuyo valor contenga un token (o alguno de `secretos`).
export function entornoHijo(env, secretos = []) {
  const salida = {};
  const conocidos = secretos.filter((s) => typeof s === "string" && s.length > 4);
  for (const [k, v] of Object.entries(env)) {
    if (k.toUpperCase() === "VANTTEC_DIBUJO_TOKEN") continue;
    if (typeof v === "string" && (TOKEN_EN_TEXTO.test(v) || conocidos.some((s) => v.includes(s)))) continue;
    salida[k] = v;
  }
  return salida;
}

// Lanza separado y resuelve en cuanto el proceso arranca (no espera a que termine ni mira su código).
export function lanzarSeparado({ archivo, args, env }) {
  return new Promise((ok, mal) => {
    let hijo;
    try {
      hijo = spawn(archivo, args, { shell: false, stdio: "ignore", detached: true, windowsHide: true, env, cwd: tmpdir() });
    } catch (e) {
      return mal(e);
    }
    hijo.once("error", mal);
    hijo.once("spawn", () => {
      hijo.removeListener("error", mal);
      hijo.on("error", () => {});
      hijo.unref();
      ok();
    });
  });
}
