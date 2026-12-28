// «vanttec-wiki revisar»: un solo informe con todo lo que hay que arreglar en la wiki. No modifica nada.
import { join, posix, relative, sep } from "node:path";
import { leerDentro, walk } from "../archivos.mjs";
import { limpiarControl } from "../estado.mjs";
import { redactarSecretos } from "../kit-proyecto.mjs";
import { revisarCitas } from "./citas.mjs";
import { lineasSinCodigo } from "./markdown.mjs";
import { revisarEnlaces, revisarFrontmatter, revisarIdeas } from "./paginas.mjs";
import { archivosDelRepo, raizDelClon } from "./repo.mjs";

// Los archivos y también las carpetas que los contienen.
function conCarpetas(archivos) {
  const rutas = new Set(archivos);
  for (const archivo of archivos) {
    for (let dir = posix.dirname(archivo); dir !== "." && !rutas.has(dir); dir = posix.dirname(dir)) rutas.add(dir);
  }
  return rutas;
}

function revisarPagina(raiz, pagina, existentes) {
  const texto = leerDentro(raiz, join(raiz, pagina));
  if (texto === null) return [{ nivel: "error", linea: 1, que: "La página no se puede leer.", hacer: "Comprueba los permisos del archivo." }];
  const lineas = lineasSinCodigo(texto);
  // Lo importado se conserva como estaba: no se le piden ideas nuevas.
  const importada = pagina.startsWith("openwiki/importado/");
  return [...revisarFrontmatter(texto), ...revisarEnlaces(pagina, lineas, existentes), ...(importada ? [] : revisarIdeas(texto, lineas))];
}

export function paginasWiki(raiz) {
  return walk(join(raiz, "openwiki"), raiz)
    .map((ruta) => relative(raiz, ruta).split(sep).join("/"))
    .filter((ruta) => ruta.endsWith(".md") && !ruta.startsWith("openwiki/."))
    .sort();
}

// Devuelve { paginas, citasComprobadas, errores, avisos } sin imprimir nada.
export function analizar(ctx, raiz) {
  const paginas = paginasWiki(raiz);
  if (!paginas.length) throw new Error("Este repositorio todavía no tiene páginas en openwiki/. Corre «vanttec-wiki crear».");
  const existentes = conCarpetas(archivosDelRepo(ctx, raiz));
  const citas = revisarCitas(ctx, raiz);
  const hallazgos = paginas.flatMap((archivo) => revisarPagina(raiz, archivo, existentes).map((h) => ({ archivo, ...h }))).concat(citas.hallazgos);
  hallazgos.sort((a, b) => a.archivo.localeCompare(b.archivo) || a.linea - b.linea);
  return {
    paginas: paginas.length,
    citasComprobadas: citas.comprobadas,
    errores: hallazgos.filter((h) => h.nivel === "error"),
    avisos: hallazgos.filter((h) => h.nivel === "aviso"),
  };
}

// Los hallazgos citan texto de las páginas: puede traer caracteres de control o un token pegado por error.
const seguro = (texto) => redactarSecretos(limpiarControl(texto));

function mostrar(ctx, { paginas, citasComprobadas, errores, avisos }) {
  ctx.decir(`\nRevisión de la wiki: ${paginas} página(s)`);
  for (const [titulo, lista] of [["ERRORES, hay que corregirlos", errores], ["AVISOS, conviene corregirlos", avisos]]) {
    if (!lista.length) continue;
    ctx.decir(`\n${titulo} (${lista.length})`);
    for (const h of lista) {
      ctx.decir(`  ${seguro(h.archivo)}:${h.linea}  ${seguro(h.que)}`);
      ctx.decir(`      Qué hacer: ${seguro(h.hacer)}`);
    }
  }
  const hayRotas = errores.some((h) => h.que.startsWith("Cita "));
  ctx.decir(`\nCitas al código: ${!citasComprobadas ? "SIN COMPROBAR" : hayRotas ? "hay citas rotas" : "comprobadas, ninguna rota"}.`);
  ctx.decir(`Resultado: ${errores.length} error(es) y ${avisos.length} aviso(s).`);
}

// Revisa, muestra el informe y devuelve true si no hay errores.
export function revisarYMostrar(ctx, raiz) {
  const informe = analizar(ctx, raiz);
  mostrar(ctx, informe);
  return informe.errores.length === 0;
}

export const revisar = (ctx) => (revisarYMostrar(ctx, raizDelClon(ctx)) ? 0 : 1);
