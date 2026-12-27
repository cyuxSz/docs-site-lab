import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { levantar, npmLocal } from "./sitio.mjs";

export const LOCAL = "127.0.0.1";

export function respuesta(metodo, ruta, portada, sesiones) {
  const cookie = metodo === "GET" && sesiones.get(ruta);
  if (!cookie) return { codigo: 404, cabeceras: {} };
  return {
    codigo: 302,
    cabeceras: {
      Location: portada,
      "Set-Cookie": `${cookie.name}=${cookie.value}; HttpOnly; SameSite=Lax; Path=/`,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  };
}

export async function abrirEntrada(portada, admin, lectura) {
  const camino = "/" + randomBytes(24).toString("hex");
  const sesiones = new Map([[`${camino}/admin`, admin], [`${camino}/lectura`, lectura]]);
  const servidor = createServer((req, res) => {
    const { codigo, cabeceras } = respuesta(req.method, req.url, portada, sesiones);
    res.writeHead(codigo, cabeceras).end();
  });
  servidor.listen(0, LOCAL);
  await once(servidor, "listening");
  // El nombre del host debe coincidir con el del portal para compartir la cookie.
  const base = `http://localhost:${servidor.address().port}${camino}`;
  return { servidor, administrador: base + "/admin", lectura: base + "/lectura" };
}

// Con «npm install --omit=dev» están las dependencias, pero no Wrangler.
export const faltaInstalar = (modulos) => [".package-lock.json", "wrangler/package.json"].some((f) => !existsSync(new URL(f, modulos)));

function abrirNavegador(url) {
  const orden = process.platform === "win32" ? "rundll32.exe" : process.platform === "darwin" ? "open" : "xdg-open";
  const args = process.platform === "win32" ? ["url.dll,FileProtocolHandler", url] : [url];
  const hijo = spawn(orden, args, { stdio: "ignore", windowsHide: true });
  hijo.on("error", () => console.log("Abre el enlace de Administrador en tu navegador."));
  hijo.unref();
}

async function probar() {
  const control = new AbortController();
  const { signal } = control;
  const parar = () => control.abort();
  process.on("SIGINT", parar);
  process.on("SIGTERM", parar);
  let sitio, entrada;
  try {
    if (faltaInstalar(new URL("../../node_modules/", import.meta.url))) {
      console.log("Instalo las dependencias con npm ci.");
      await npmLocal(["ci", "--include=dev", "--no-audit", "--no-fund"], signal);
    }
    sitio = await levantar({ manual: true, signal, avisar: console.log });
    const portada = sitio.origen + "/";
    entrada = await abrirEntrada(portada, await sitio.entrar(), await sitio.entrar(true));
    signal.throwIfAborted();
    console.log("Administrador:", entrada.administrador);
    console.log("Solo lectura:", entrada.lectura);
    console.log("Portada:", portada);
    console.log("Pulsa Ctrl+C para cerrar el portal.");
    if (!process.argv.includes("--no-abrir")) abrirNavegador(entrada.administrador);
    await once(signal, "abort");
  } catch (e) {
    if (e !== signal.reason && !(signal.aborted && e.name === "AbortError")) throw e;
  } finally {
    console.log("Cierro los procesos y borro los datos temporales.");
    entrada?.servidor.close();
    entrada?.servidor.closeAllConnections();
    await sitio?.cerrar();
    process.off("SIGINT", parar);
    process.off("SIGTERM", parar);
  }
}

if (import.meta.main) probar().catch((e) => {
  console.error("Error al probar el portal.", e.message);
  process.exitCode = 1;
});
