// Buscar programas en el PATH y abrirlos sin que sus argumentos se interpreten como comandos.
import { accessSync, constants, statSync } from "node:fs";
import { posix, win32 } from "node:path";

// En Windows los nombres de variables no distinguen mayúsculas: puede ser PATH o Path.
const variable = (env, nombre) => Object.entries(env).find(([clave]) => clave.toUpperCase() === nombre)?.[1] ?? "";

// En POSIX un archivo sin permiso de ejecución no cuenta: se sigue buscando, como hace la terminal.
const esEjecutable = (ruta) => {
  try {
    accessSync(ruta, constants.X_OK);
    return statSync(ruta).isFile();
  } catch {
    return false;
  }
};

// Ruta completa de `nombre` en el PATH, o null. Se saltan las carpetas relativas del PATH (como «.»): así un
// archivo del repositorio no puede hacerse pasar por el programa. `extensiones` son las que se prueban en Windows.
export function buscarEnPath(nombre, { env, plataforma, existe = esEjecutable, extensiones = [".exe", ".cmd", ".bat"] }) {
  const enWindows = plataforma === "win32";
  const path = enWindows ? win32 : posix;
  for (const entrada of variable(env, "PATH").split(path.delimiter)) {
    const carpeta = entrada.replace(/^"(.*)"$/, "$1");
    if (!path.isAbsolute(carpeta)) continue;
    for (const extension of enWindows ? extensiones : [""]) {
      const ruta = path.join(carpeta, nombre + extension);
      if (existe(ruta)) return ruta;
    }
  }
  return null;
}

// Entre comillas dobles, cmd.exe solo sigue interpretando % y las propias comillas; una barra invertida al final
// escaparía la comilla de cierre. Nada de eso hace falta aquí, así que se rechaza en vez de intentar escaparlo.
function entreComillas(texto) {
  if (/["%\p{Cc}]|\\$/u.test(texto)) throw new Error(`No se puede pasar este texto a un programa .cmd de forma segura: ${JSON.stringify(texto)}`);
  return `"${texto}"`;
}

// Qué ejecutar para abrir `ruta` con `args`. Los .cmd y .bat de Windows (así instala npm sus comandos) necesitan
// cmd.exe; todo lo demás se abre directamente, sin shell.
export function comandoPara(ruta, args, { env, plataforma }) {
  if (plataforma !== "win32" || !/\.(cmd|bat)$/i.test(ruta)) return { archivo: ruta, args, opciones: {} };
  const linea = [ruta, ...args].map(entreComillas).join(" ");
  return {
    archivo: win32.join(variable(env, "SYSTEMROOT") || "C:\\Windows", "System32", "cmd.exe"),
    args: ["/d", "/v:off", "/s", "/c", `"${linea}"`],
    opciones: { windowsVerbatimArguments: true },
  };
}
