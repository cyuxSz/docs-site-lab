// Estado de auditoría de una página: fuente única de los valores, sus etiquetas visibles y su validación.
// Módulo puro y sin imports: lo usan el build (tools/fetch.mjs), el Worker (lib/hardware-core.mjs) y el navegador
// (src/lib/auditoria.ts).

export const ESTADOS_AUDITORIA = Object.freeze(["sin-auditar", "en-revision", "auditada"]);

export const ETIQUETAS_AUDITORIA = Object.freeze({
  "sin-auditar": "Sin auditar",
  "en-revision": "En revisión",
  auditada: "Auditada",
});

// Estado de una página que no tiene ninguno guardado (hardware) o cuyo valor guardado no se reconoce.
export const ESTADO_INICIAL = ESTADOS_AUDITORIA[0];

// Solo los tres valores exactos (sin recortar ni cambiar mayúsculas).
export const esEstadoAuditoria = (v) => typeof v === "string" && ESTADOS_AUDITORIA.includes(v);

const MAX_AVISO = 240;
const MAX_VALOR = 40;

// Lee el `estado` del frontmatter. Válido → { estado, aviso: null }; ausente o vacío → sin estado y sin aviso;
// cualquier otra cosa → sin estado y un aviso de una línea (sin caracteres de control, acotado) para el log del build.
export function leerEstado(v) {
  if (v === undefined || v === null) return { estado: null, aviso: null };
  const texto = typeof v === "string" ? v.trim() : v;
  if (texto === "") return { estado: null, aviso: null };
  if (esEstadoAuditoria(texto)) return { estado: texto, aviso: null };
  const limpio = String(typeof texto === "string" ? texto : JSON.stringify(texto) ?? typeof texto)
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const corto = limpio.length > MAX_VALOR ? `${limpio.slice(0, MAX_VALOR)}…` : limpio;
  const aviso = `estado «${corto}» no es válido y se ignora (valores válidos: ${ESTADOS_AUDITORIA.join(", ")})`;
  return { estado: null, aviso: aviso.slice(0, MAX_AVISO) };
}

function columnas(blancos, inicio = 0) {
  let columna = inicio;
  for (const c of blancos) columna += c === "\t" ? 4 - columna % 4 : 1;
  return columna - inicio;
}

const RAYA = /^ {0,3}([-*])(?:[ \t]*\1){2,}[ \t]*$/; // «- - -» es una raya, no una lista

// Títulos de los bloques (H2 con contenido) que no llevan su idea debajo: `> **Idea:** una frase.`
// Mismo criterio que src/lib/wiki-lectura.mjs. Solo sirve para avisar: la idea la escribe el autor.
export function bloquesSinIdea(md) {
  const lineas = [];
  let cerco = "";
  let parrafo = false;
  let lista = 0; // columna donde empieza el contenido de la lista abierta; 0 fuera de una lista
  for (const linea of String(md).split(/\r?\n/)) {
    const [, marca = "", resto = ""] = linea.match(/^ {0,3}(`{3,}(?!`)(?!.*`)|~{3,})([^]*)$/) ?? [];
    // Cierra el mismo carácter, al menos igual de largo y sin nada detrás.
    if (cerco ? marca.startsWith(cerco) && !resto.trim() : marca) cerco = cerco ? "" : marca;
    const sangria = columnas(linea.match(/^\s*/)[0]);
    const enLista = lista > 0 && sangria >= lista;
    const subrayado = parrafo && /^ {0,3}(?:=+|-+)[ \t]*$/.test(linea); // «===» o «---» lo convierte en título: ahí termina
    if (linea.trim() && !enLista) {
      const [, sangrado, vineta, hueco] = (!cerco && !subrayado && !RAYA.test(linea) && linea.match(/^( {0,3})([-+*]|\d{1,9}[.)])([ \t]+|$)/)) || [];
      const inicio = vineta ? sangrado.length + vineta.length : 0;
      const ancho = vineta ? columnas(hueco, inicio) : 0;
      // Solo el número 1 puede interrumpir un párrafo.
      lista = vineta && !(parrafo && /^\d/.test(vineta) && Number(vineta.slice(0, -1)) !== 1)
        ? inicio + (ancho >= 1 && ancho <= 4 ? ancho : 1) : 0;
    }
    // Lo que va dentro de una lista o de un bloque de código, con cerco o sangrado, es contenido: ni título ni idea.
    const contenido = cerco || marca || enLista || /^(?: {4}| {0,3}\t)/.test(linea);
    parrafo = !contenido && !lista && !subrayado && Boolean(linea.trim()) && !RAYA.test(linea) && !/^ {0,3}(?:#{1,6}(?:\s|$)|>)/.test(linea);
    lineas.push(contenido && linea.trim() ? "contenido" : linea.trim());
  }
  const conTexto = lineas.filter(Boolean);
  return conTexto.flatMap((linea, i) => {
    const titulo = linea.match(/^##\s+(.+?)\s*#*$/)?.[1];
    const sigue = conTexto[i + 1] ?? "";
    if (!titulo || !sigue || /^##?\s/.test(sigue)) return [];
    return /^>\s*\*\*Idea:?\*\*:?\s*\S/i.test(sigue) ? [] : [titulo];
  });
}
