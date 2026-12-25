// Comprueba las citas al código con el script del kit (tools/wiki_claims.py) y traduce su salida.
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = "tools/wiki_claims.py";
// Se corre la copia del portal, nunca la del repositorio revisado: esa puede traer cualquier código.
const COPIA_DEL_PORTAL = fileURLToPath(new URL(`../../plantillas/kit/${SCRIPT}`, import.meta.url));
// Python arranca en la carpeta de esa copia, para que tampoco busque nada en el repositorio.
const EN_EL_PORTAL = { cwd: dirname(COPIA_DEL_PORTAL) };

const QUE_HACER = {
  CAMBIADA: "Abre el código citado. Si la frase ya no es cierta, corrígela; si lo sigue siendo, corre «python tools/wiki_claims.py stamp --revisado».",
  FALTA: "El archivo citado no existe. Busca su ruta nueva y corrige el enlace.",
  FUERA: "Las líneas citadas no existen. Abre el archivo y corrige los números de línea.",
  ILEGIBLE: "Guarda la página con codificación UTF-8.",
  MOVIDA: "El código solo cambió de lugar. Corre «python tools/wiki_claims.py check --fix-moved».",
  SIN_CERRAR: "Cierra el bloque de código con la misma marca con la que se abrió.",
  SIN_REGISTRO: "Revisa las citas y corre «python tools/wiki_claims.py stamp» para crear el registro.",
  NUEVA: "Comprueba que la frase es cierta y regístrala con «python tools/wiki_claims.py stamp».",
};

const PROBLEMA = new RegExp(`^(${Object.keys(QUE_HACER).join("|")})\\s+(.*)$`);

// Se prueba cada nombre de verdad: en Windows, python3 puede ser solo un acceso a la tienda.
function buscarPython(ctx) {
  for (const nombre of ["python3", "python", "py"]) {
    const ruta = ctx.buscar(nombre);
    if (!ruta) continue;
    const r = ctx.correr(ruta, ["--version"], EN_EL_PORTAL);
    if (r.status === 0 && /^Python 3\./.test(`${r.stdout}${r.stderr}`)) return ruta;
  }
  return null;
}

function leerProblema(linea) {
  const m = linea.match(PROBLEMA);
  if (!m) return null;
  const [, tipo, detalle] = m;
  const lugar = detalle.match(/^(.+?\.md):(\d+)\s+(.*)$/) ?? detalle.match(/^(.+?\.md)()\s+(.*)$/) ?? ["", "openwiki", "", detalle];
  return {
    nivel: tipo === "NUEVA" ? "aviso" : "error",
    archivo: lugar[1],
    linea: Number(lugar[2]) || 1,
    que: `Cita ${tipo}: ${lugar[3]}`,
    hacer: QUE_HACER[tipo],
  };
}

// Devuelve { comprobadas, hallazgos }. `comprobadas` es false si no se pudo saber si las citas están bien.
export function revisarCitas(ctx, raiz) {
  const sinComprobar = (nivel, que, hacer) => ({ comprobadas: false, hallazgos: [{ nivel, archivo: SCRIPT, linea: 1, que, hacer }] });
  if (!existsSync(join(raiz, SCRIPT))) {
    return sinComprobar("aviso", "Falta el script que comprueba las citas: no se sabe si están bien.", "Corre «vanttec-wiki crear» para copiar los archivos del kit que falten.");
  }
  const python = buscarPython(ctx);
  if (!python) {
    return sinComprobar("aviso", "No se encontró Python 3: no se sabe si las citas están bien.", "Instala Python 3 desde https://www.python.org/downloads/ y vuelve a correr «vanttec-wiki revisar».");
  }
  // -I: modo aislado, sin variables PYTHON* ni módulos de otras carpetas. -B: sin dejar __pycache__.
  const r = ctx.correr(python, ["-I", "-B", COPIA_DEL_PORTAL, "check", "--raiz", raiz], EN_EL_PORTAL);
  const hallazgos = String(r.stdout ?? "").split(/\r?\n/).map(leerProblema).filter(Boolean);
  // Termina con 0 (todo bien) o con 1 y la lista de problemas; cualquier otra cosa es que el script se rompió.
  if (r.status !== 0 && !(r.status === 1 && hallazgos.length)) {
    const detalle = String(r.stderr ?? "").trim().split(/\r?\n/).pop() || r.error?.message || "sin detalle";
    return sinComprobar("error", `El script de citas falló: ${detalle}`, "Corre «python tools/wiki_claims.py check» para ver el error completo. Si habla de JSON, openwiki/.claims/claims.json está dañado.");
  }
  return { comprobadas: true, hallazgos };
}
