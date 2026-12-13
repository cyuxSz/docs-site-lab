// Lote O4b: «Salir» (src/lib/pwa.ts y src/layouts/Base.astro) borra los borradores sin conexión y avisa con el
// diálogo #salir-borradores. Las guardas de O3a/O3b prohíben «borradores» en esos archivos para que la lógica del
// editor y de la cola no se meta ahí; esto quita exactamente lo que O4b añade y deja el resto para que la guarda siga.
const LINEA_IMPORT = /^import \{ BD_BORRADORES, abrirAlmacen \} from "\.\/borradores\.ts";$/m;

export function sinLoPermitidoO4b(rel, crudo) {
  const src = String(crudo).replace(/\r\n/g, "\n");
  const r = rel.replace(/^(\.\.\/)+/, "");
  if (r === "src/layouts/Base.astro") return src.replace(/salir-borradores/g, "");
  if (r !== "src/lib/pwa.ts") return src;
  // Solo esta importación de ./borradores.ts: nada del editor, de la cola ni de la interfaz de borradores.
  const imports = src.match(/^import\b[^;]*borradores[^;]*;$/gm) ?? [];
  if (imports.length !== 1 || !LINEA_IMPORT.test(imports[0])) return src;
  return src
    .replace(LINEA_IMPORT, "")
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/salir-borradores/g, "")
    .replace(/\b(contarBorradoresAConservar|borrarBorradores|BD_BORRADORES)\b/g, "")
    .replace(/\bborradores(\?)?: "todos" \| "sobrantes"/g, "")
    .replace(/\bborradores = "todos"/g, "")
    .replace(/\bborradores: "sobrantes"/g, "")
    .replace(/\bborradores === "sobrantes"/g, "")
    // O4c: limpiarAlSalir informa si la base se borró (InformeSalida) y conectarSalir lo lee. Solo estas tres formas.
    .replace(/\{ borradores: boolean \}/g, "")
    .replace(/\{ borradores: baseBorrada \}/g, "")
    .replace(/\binforme\?\.borradores === false\b/g, "");
}
