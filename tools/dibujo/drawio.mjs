// draw.io Desktop: detectarlo y exportar un .drawio a SVG por línea de órdenes (sin shell).
import { spawn } from "node:child_process";
import { statSync } from "node:fs";
import { isAbsolute, posix, win32, join } from "node:path";
import { ErrorCli } from "./api.mjs";
import { variable } from "./lanzar.mjs";

const VAR_DRAWIO = "VANTTEC_DIBUJO_DRAWIO";

const esArchivo = (r) => {
  try { return statSync(r).isFile(); } catch { return false; }
};

// -> { archivo, prefijo } o null. Con VANTTEC_DIBUJO_DRAWIO no válida lanza ErrorCli (no se busca en otro sitio).
export function detectarDrawio({ plataforma, env = {}, existe = esArchivo, execPath = process.execPath }) {
  const w = plataforma === "win32";
  const m = w ? win32 : posix;
  const dato = (n) => variable(env, n, plataforma);
  const abs = (v) => typeof v === "string" && m.isAbsolute(v);

  const forzado = dato(VAR_DRAWIO);
  if (forzado !== undefined && forzado !== "") {
    if (forzado === "ninguno") return null;
    if (!abs(forzado) || !existe(forzado)) throw new ErrorCli(`${VAR_DRAWIO} tiene que ser «ninguno» o la ruta absoluta de un ejecutable de draw.io que exista.`);
    return /\.mjs$/i.test(forzado) ? { archivo: execPath, prefijo: [forzado] } : { archivo: forzado, prefijo: [] };
  }

  const candidatos = [];
  const delimitador = w ? ";" : ":";
  const nombres = w ? ["draw.io.exe"] : ["drawio", "draw.io"];
  for (const crudo of String(dato("PATH") ?? "").split(delimitador)) {
    const d = w ? crudo.trim().replace(/^"(.*)"$/, "$1") : crudo;
    if (abs(d)) for (const n of nombres) candidatos.push(m.join(d, n));
  }
  if (plataforma === "darwin") {
    const rel = ["draw.io.app", "Contents", "MacOS", "draw.io"];
    candidatos.push(posix.join("/Applications", ...rel));
    const home = dato("HOME");
    if (abs(home)) candidatos.push(posix.join(home, "Applications", ...rel));
  }
  if (w) {
    for (const v of ["ProgramFiles", "ProgramFiles(x86)"]) if (abs(dato(v))) candidatos.push(win32.join(dato(v), "draw.io", "draw.io.exe"));
    if (abs(dato("LOCALAPPDATA"))) candidatos.push(win32.join(dato("LOCALAPPDATA"), "Programs", "draw.io", "draw.io.exe"));
  }
  const hallado = candidatos.find((c) => existe(c));
  return hallado ? { archivo: hallado, prefijo: [] } : null;
}

export function argsExportar(entrada, salida) {
  for (const r of [entrada, salida]) {
    if (typeof r !== "string" || !isAbsolute(r)) throw new Error("Las rutas de exportación tienen que ser absolutas.");
  }
  return ["-x", "-f", "svg", "-o", salida, entrada];
}

// En Windows kill() solo mata el proceso raíz y draw.io (Electron) deja hijos: se mata el árbol con taskkill /T (sin shell).
// En el resto, kill(). Espera a taskkill un máximo de 5 s.
function matar(hijo) {
  if (!hijo) return Promise.resolve();
  const sencillo = () => { try { hijo.kill(); } catch { /* ya terminó */ } };
  if (process.platform !== "win32" || !Number.isInteger(hijo.pid)) {
    sencillo();
    return Promise.resolve();
  }
  return new Promise((ok) => {
    const listo = () => { clearTimeout(tope); ok(); };
    const tope = setTimeout(() => { sencillo(); ok(); }, 5000);
    try {
      const raiz = process.env.SystemRoot || process.env.windir || String.raw`C:\Windows`;
      const t = spawn(join(raiz, "System32", "taskkill.exe"), ["/PID", String(hijo.pid), "/T", "/F"], { shell: false, stdio: "ignore", windowsHide: true });
      t.once("error", () => { sencillo(); listo(); });
      t.once("close", (codigo) => { if (codigo !== 0) sencillo(); listo(); });
    } catch {
      sencillo();
      listo();
    }
  });
}

// Resuelve con código 0; en cualquier otro caso (código, señal, no arranca, tiempo) rechaza con ErrorCli.
export function exportarSvg(drawio, entrada, salida, { env, tiempoMs = 60_000 } = {}) {
  const args = [...drawio.prefijo, ...argsExportar(entrada, salida)];
  return new Promise((ok, mal) => {
    let hecho = false;
    const fin = (fn, valor) => {
      if (hecho) return;
      hecho = true;
      clearTimeout(reloj);
      fn(valor);
    };
    let hijo;
    let vencido = false;
    const reloj = setTimeout(async () => {
      const msg = new ErrorCli(`draw.io Desktop tardó más de ${Math.round(tiempoMs / 1000)} s en exportar el SVG (se cortó por tiempo).`);
      vencido = true;
      await matar(hijo);
      fin(mal, msg);
    }, tiempoMs);
    try {
      hijo = spawn(drawio.archivo, args, { shell: false, stdio: "ignore", windowsHide: true, env });
    } catch {
      return fin(mal, new ErrorCli("No se pudo lanzar draw.io Desktop para exportar el SVG."));
    }
    hijo.once("error", () => fin(mal, new ErrorCli("No se pudo lanzar draw.io Desktop para exportar el SVG.")));
    hijo.once("close", (codigo, senal) => {
      if (vencido) return;
      if (codigo === 0) return fin(ok);
      fin(mal, new ErrorCli(`draw.io Desktop no pudo exportar el SVG (${senal ? `señal ${senal}` : `código ${codigo}`}).`));
    });
  });
}
