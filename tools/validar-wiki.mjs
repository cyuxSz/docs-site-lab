// Reglas de las páginas de openwiki/: encabezado YAML, enlaces entre páginas y citas al código (`archivo#L10-L20`).
// Mismo criterio que plantillas/kit/tools/wiki_claims.py: si cambia uno, cambia el otro. Módulo puro, sin red ni disco: lo
// usan el Worker (lib/wiki-core.mjs) antes de proponer un cambio y el build (tools/revision-citas.mjs).
import { ESTADOS_AUDITORIA } from "./auditoria.mjs";
import { valorEntreComillas } from "./frontmatter.mjs";

// Tras una apertura con ``` no puede haber más acentos graves en la línea: eso es código en línea.
// (?!`) toma la racha entera: sin él, una línea larga se releería una vez por cada acento.
const CERCA = /^ {0,3}(`{3,}(?!`)(?!.*`)|~{3,})/;
const ESQUEMA = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const CAMPO = /^[\w-]+:(\s|$)/;
const DEFINICION = /^ {0,3}\[[^\]]+\]:\s*(?:<([^<>]*)>|(\S+))/;

// Igual que Path.read_text + split de Python: \r\n y \r sueltos cuentan como \n.
export const lineasDe = (texto) => texto.replace(/\r\n?/g, "\n").split("\n");

// Une una ruta relativa a la carpeta de `pagina`. null si sale del repositorio.
export function resolverRuta(pagina, destino) {
  const pila = pagina.split("/").slice(0, -1);
  for (const s of destino.split("/")) {
    if (s === "" || s === ".") continue;
    if (s !== "..") pila.push(s);
    else if (!pila.length) return null;
    else pila.pop();
  }
  return pila.join("/");
}

// El texto llega de una persona y una sola línea puede medir 200 KB: aquí cada línea se recorre una vez. Una regex global con
// `[^\]]*` o `[^)\s]+` volvería a leerla entera desde cada corchete.
// Busca hacia delante el siguiente carácter de `re` (con «g»); `i` nunca retrocede, así que no se relee nada.
function siguiente(linea, re) {
  let en = -1;
  return (i) => {
    if (en < i) {
      re.lastIndex = i;
      en = re.exec(linea)?.index ?? linea.length;
    }
    return en;
  };
}
// Lo que casa `re` (con «y») en una posición; recuerda la última porque varios corchetes pueden acabar en el mismo sitio.
function enPosicion(linea, re) {
  let [en, m] = [-1, null];
  return (i) => {
    if (en !== i) {
      re.lastIndex = i;
      [en, m] = [i, re.exec(linea)];
    }
    return m;
  };
}

// Citas de una línea, como /\[([^\]]*)\]\(([^)#\s]+)#L(\d+)(?:-L(\d+))?\)/g.
function citasLinea(linea) {
  const out = [];
  const finRuta = siguiente(linea, /[)#\s]/g);
  const lineasCitadas = enPosicion(linea, /#L(\d+)(?:-L(\d+))?\)/y);
  for (let a = linea.indexOf("["); a >= 0; ) {
    const b = linea.indexOf("]", a);
    if (b < 0) break;
    let hasta = b + 1;
    if (linea[hasta] === "(") {
      const ruta = hasta + 1;
      const f = finRuta(ruta);
      const m = f > ruta ? lineasCitadas(f) : null;
      if (m) {
        hasta = f + m[0].length;
        out.push({ desde: a, hasta, texto: linea.slice(a + 1, b), destino: linea.slice(ruta, f), inicio: m[1], fin: m[2] });
      }
    }
    a = linea.indexOf("[", hasta);
  }
  return out;
}

// Destinos de los enlaces de una línea, como /\]\(\s*(?:<([^<>]*)>|([^)\s]+))(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g.
function enlacesLinea(linea) {
  const out = [];
  const noBlanco = siguiente(linea, /\S/g);
  const finDestino = siguiente(linea, /[)\s]/g);
  const angulo = /<([^<>]*)>/y;
  const COLA = /(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/y;
  const [colaAngulo, cola] = [enPosicion(linea, COLA), enPosicion(linea, COLA)];
  for (let b = linea.indexOf("]("); b >= 0; ) {
    const p = noBlanco(b + 2);
    let hasta = b + 1;
    angulo.lastIndex = p;
    const entre = linea[p] === "<" ? angulo.exec(linea) : null;
    const finAngulo = entre ? p + entre[0].length : 0;
    let m = entre ? colaAngulo(finAngulo) : null;
    if (m) {
      hasta = finAngulo + m[0].length;
      out.push(entre[1]);
    } else {
      const f = finDestino(p);
      m = f > p ? cola(f) : null;
      if (m) {
        hasta = f + m[0].length;
        out.push(linea.slice(p, f));
      }
    }
    b = linea.indexOf("](", hasta);
  }
  return out;
}

// Intervalos [inicio, fin) de código en línea: cada racha de N comillas se empareja con la siguiente de N exactas.
function tramosCodigo(linea) {
  const rachas = [...linea.matchAll(/`+/g)].map((m) => [m.index, m.index + m[0].length]);
  const porTamano = new Map();
  rachas.forEach(([a, b], i) => {
    const iguales = porTamano.get(b - a);
    if (iguales) iguales.push(i);
    else porTamano.set(b - a, [i]);
  });
  const puntero = new Map();
  const tramos = [];
  for (let i = 0; i < rachas.length; ) {
    const tam = rachas[i][1] - rachas[i][0];
    const posiciones = porTamano.get(tam);
    let p = puntero.get(tam) ?? 0;
    while (p < posiciones.length && posiciones[p] <= i) p++;
    puntero.set(tam, p);
    if (p >= posiciones.length) i++;
    else {
      tramos.push([rachas[i][0], rachas[posiciones[p]][1]]);
      i = posiciones[p] + 1;
    }
  }
  return tramos;
}

// Líneas fuera de los bloques de código, con sus tramos de código en línea.
function* prosa(lineas) {
  let cerca = "";
  for (const [i, linea] of lineas.entries()) {
    const marca = CERCA.exec(linea)?.[1] ?? "";
    if (cerca) {
      if (marca && marca[0] === cerca[0] && marca.length >= cerca.length && linea.trim() === marca[0].repeat(linea.trim().length)) cerca = "";
      continue;
    }
    if (marca) cerca = marca;
    else yield { n: i + 1, linea, codigo: linea.includes("`") ? tramosCodigo(linea) : [] };
  }
}

// La línea con cada cita cambiada por su texto.
function enunciado(linea, citas) {
  const trozos = [];
  let desde = 0;
  for (const c of citas) {
    trozos.push(linea.slice(desde, c.desde), c.texto);
    desde = c.hasta;
  }
  return trozos.join("") + linea.slice(desde);
}
const limpiar = (texto) => texto.replace(/^\s*(?:[-*]|\d+\.|\|)\s*/, "").replace(/\s+/g, " ").trim();

// Citas al código de una página (`pagina` es su ruta desde la raíz del repo). `ruta` es null si apunta fuera del repo.
export function citasWiki(md, pagina) {
  const citas = [];
  for (const { n, linea, codigo } of prosa(lineasDe(md))) {
    const halladas = citasLinea(linea);
    if (!halladas.length) continue;
    const texto = limpiar(enunciado(linea, halladas)); // uno para todas las citas de la línea
    let t = 0;
    for (const { desde, destino, inicio: primera, fin: ultima } of halladas) {
      while (t < codigo.length && codigo[t][1] <= desde) t++;
      if ((t < codigo.length && codigo[t][0] <= desde) || ESQUEMA.test(destino)) continue;
      const inicio = Number(primera);
      citas.push({ linea: n, ruta: resolverRuta(pagina, destino), destino, inicio, fin: ultima === undefined ? inicio : Number(ultima), texto });
    }
  }
  return citas;
}

const claveCita = (c) => `${c.ruta ?? c.destino}#L${c.inicio}-L${c.fin}`;
const rango = (a, b) => (a === b ? `línea ${a}` : `líneas ${a}-${b}`);

// Enlaces a otras páginas de openwiki/: { linea, destino, pagina }, con la ruta desde la raíz del repo.
function enlacesPaginas(md, pagina) {
  const out = [];
  for (const { n, linea, codigo } of prosa(lineasDe(md))) {
    const trozos = [];
    let desde = 0;
    for (const [a, b] of codigo) {
      trozos.push(linea.slice(desde, a), "`".repeat(b - a));
      desde = b;
    }
    const visible = trozos.join("") + linea.slice(desde);
    const definicion = DEFINICION.exec(visible);
    const hallados = [...enlacesLinea(visible), ...(definicion ? [definicion[1] ?? definicion[2]] : [])];
    for (const destino of hallados) {
      let limpio = destino.split(/[#?]/)[0];
      try {
        limpio = decodeURIComponent(limpio);
      } catch {
        // Un % suelto no es una secuencia válida: se toma tal cual.
      }
      if (!limpio.endsWith(".md") || limpio.startsWith("/") || ESQUEMA.test(destino)) continue;
      const ruta = resolverRuta(pagina, limpio);
      if (ruta?.startsWith("openwiki/")) out.push({ linea: n, destino, pagina: ruta });
    }
  }
  return out;
}

// Problemas del encabezado: { linea, mensaje, falla }. Un «---» que no encierra campos es una raya normal.
function problemasEncabezado(md) {
  const lineas = lineasDe(md);
  if (lineas[0].replace(/^\ufeff/, "").trimEnd() !== "---") {
    return [{ linea: 1, falla: false, mensaje: "La página no tiene encabezado. Añade al principio «---», «title: …», «description: …» y «---»." }];
  }
  const fin = lineas.findIndex((l, i) => i > 0 && l.trimEnd() === "---");
  if (fin < 0) {
    return CAMPO.test(lineas[1] ?? "") ? [{ linea: 1, falla: true, mensaje: "El encabezado no se cierra. Añade una línea «---» después del último campo." }] : [];
  }
  if (!lineas.slice(1, fin).some((l) => /^[\w-]+:(?!\/\/)/.test(l))) return []; // texto entre dos rayas
  const out = [];
  const vistos = new Set();
  const falla = (linea, mensaje) => out.push({ linea, falla: true, mensaje });
  for (let i = 1; i < fin; i++) {
    const l = lineas[i];
    if (!l.trim() || l.startsWith("#")) continue;
    const corta = l.trim().slice(0, 60);
    if (/^[ \t]/.test(l) || /^-(\s|$)/.test(l)) {
      if (!vistos.size) falla(i + 1, `«${corta}» no pertenece a ningún campo del encabezado. Escribe «campo: valor».`);
      continue;
    }
    if (!CAMPO.test(l)) {
      falla(i + 1, `«${corta}» no es un campo del encabezado. Escribe «campo: valor», con un espacio tras los dos puntos.`);
      continue;
    }
    const nombre = l.slice(0, l.indexOf(":"));
    let valor = l.slice(nombre.length + 1).trim();
    if (/^["']/.test(valor)) {
      // Un valor entre comillas puede seguir en las líneas con sangría.
      let j = i + 1;
      while (j < fin && (/^[ \t]/.test(lineas[j]) || !lineas[j].trim())) j++;
      valor = lineas.slice(i, j).join("\n").slice(nombre.length + 1).trim();
    }
    const entero = valorEntreComillas(valor);
    if (vistos.has(nombre)) falla(i + 1, `El campo «${nombre}» está repetido. Deja solo uno.`);
    vistos.add(nombre);
    if (/^["']/.test(valor) && entero === null) falla(i + 1, `Las comillas de «${nombre}» no se cierran bien.`);
    if (nombre === "estado") {
      const estado = (entero ?? valor).replace(/\s#.*$/, "").trimEnd().replace(/^["']|["']$/g, "");
      if (estado && !ESTADOS_AUDITORIA.includes(estado)) falla(i + 1, `El estado «${estado.slice(0, 40)}» no es válido. Usa ${ESTADOS_AUDITORIA.join(", ")}.`);
    }
  }
  if (!vistos.has("title")) out.push({ linea: 1, falla: false, mensaje: "El encabezado no tiene «title». Añade «title: Nombre de la página»." });
  return out;
}

function sinCerrar(md) {
  let cerca = "";
  let desde = 0;
  for (const [i, linea] of lineasDe(md).entries()) {
    const marca = CERCA.exec(linea)?.[1] ?? "";
    if (cerca && marca[0] === cerca[0] && marca.length >= cerca.length && linea.trim() === marca[0].repeat(linea.trim().length)) cerca = "";
    else if (!cerca && marca) [cerca, desde] = [marca, i + 1];
  }
  return cerca ? desde : 0;
}

export const MAX_ARCHIVOS_CITADOS = 15;

// Comprueba `md` antes de proponerlo. `original` es la página publicada: lo que ya estaba mal ahí solo avisa, porque quien
// corrige una errata no tiene por qué arreglarlo. `existe(ruta)` dice si una página está en el repo y `leerLineas(ruta)`
// da las líneas de un archivo citado, null si no existe o undefined si no se pudo comprobar.
export async function validarWiki({ md, original, pagina, existe, leerLineas }) {
  const errores = [];
  const avisos = [];
  const poner = (lista, linea, mensaje) => lista.push({ linea, mensaje });

  const antes = new Set(problemasEncabezado(original).map((p) => p.mensaje));
  for (const p of problemasEncabezado(md)) poner(p.falla && !antes.has(p.mensaje) ? errores : avisos, p.linea, p.mensaje);

  const abierto = sinCerrar(md);
  if (abierto) poner(sinCerrar(original) ? avisos : errores, abierto, "Este bloque de código no se cierra. Añade una línea con las mismas comillas (```) donde termina.");

  const enlacesAntes = new Set(enlacesPaginas(original, pagina).map((e) => e.pagina));
  for (const e of enlacesPaginas(md, pagina)) {
    if (existe(e.pagina)) continue;
    poner(enlacesAntes.has(e.pagina) ? avisos : errores, e.linea, `El enlace a «${e.destino}» no lleva a ninguna página (${e.pagina}). Corrige la ruta o quita el enlace.`);
  }

  const citasAntes = citasWiki(original, pagina);
  const textos = new Map(); // cita → textos de las líneas que la tenían
  for (const c of citasAntes) textos.set(claveCita(c), (textos.get(claveCita(c)) ?? new Set()).add(c.texto));
  const archivos = new Map();
  for (const c of citasWiki(md, pagina)) {
    const donde = `${c.ruta ?? c.destino} (${rango(c.inicio, c.fin)})`;
    const publicados = textos.get(claveCita(c));
    if (publicados) {
      if (!publicados.has(c.texto)) poner(avisos, c.linea, `Editaste una línea que cita ${donde}. Comprueba que lo que dice sigue siendo cierto.`);
      continue;
    }
    if (c.ruta === null) {
      poner(errores, c.linea, `La cita a «${c.destino}» apunta fuera del repositorio. Usa una ruta relativa a esta página.`);
      continue;
    }
    if (c.inicio < 1 || c.fin < c.inicio) {
      poner(errores, c.linea, `La cita a ${donde} tiene las líneas al revés o en cero. Escribe #L<primera>-L<última>.`);
      continue;
    }
    if (!archivos.has(c.ruta)) archivos.set(c.ruta, archivos.size < MAX_ARCHIVOS_CITADOS ? await leerLineas(c.ruta) : undefined);
    const lineas = archivos.get(c.ruta);
    if (lineas === undefined) poner(avisos, c.linea, `No se pudo comprobar la cita a ${donde}. Revísala antes de enviar.`);
    else if (lineas === null) poner(errores, c.linea, `La cita a ${donde} está rota: ese archivo no existe. Corrige la ruta o quita la cita.`);
    else if (c.fin > lineas.length) poner(errores, c.linea, `La cita a ${donde} está rota: el archivo tiene ${lineas.length} ${lineas.length === 1 ? "línea" : "líneas"}. Corrige las líneas o quita la cita.`);
    else poner(avisos, c.linea, `Cita nueva a ${donde}. Quien revise la propuesta debe registrarla.`);
  }
  return { errores, avisos };
}
