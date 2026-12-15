import { markdownToMdast } from "satteri";

// Neutraliza el HTML de las wikis y convierte los estados de la wiki (palabras en negrita o emojis) en íconos, solo
// fuera de código. Sin efectos al importarse (lo usa tools/fetch.mjs y lo prueban los tests).

// Aplica fn al texto de un bloque (líneas unidas con \n) que no está en `código en línea`, al estilo CommonMark:
// un span solo se cierra con una racha de backticks de la misma longitud que la de apertura; sin cierre, la racha es
// texto literal. Un backtick precedido de "\" no abre span. Ante la duda se detecta menos código (lo seguro).
function conSpans(texto, fn) {
  let out = "";
  let buf = "";
  let bufIni = 0;
  let i = 0;
  while (i < texto.length) {
    const c = texto[i];
    if (c === "\\") {
      buf += texto.slice(i, i + 2);
      i += 2;
    } else if (c === "`") {
      let j = i;
      while (texto[j] === "`") j++;
      const n = j - i;
      let k = j;
      let fin = -1;
      while (k < texto.length) {
        if (texto[k] !== "`") {
          k++;
          continue;
        }
        let m = k;
        while (texto[m] === "`") m++;
        if (m - k === n) {
          fin = m;
          break;
        }
        k = m;
      }
      if (fin < 0) {
        buf += texto.slice(i, j);
        i = j;
      } else {
        out += fn(buf, bufIni) + texto.slice(i, fin);
        buf = "";
        bufIni = fin;
        i = fin;
      }
    } else {
      buf += c;
      i++;
    }
  }
  return out + fn(buf, bufIni);
}

const ATX = /^\s{0,3}#{1,6}(\s|$)/;
const ITEM = /^\s{0,3}([-*+]|\d{1,9}[.)])(\s|$)|^\s{0,3}>/;
const CORTE = /^\s{0,3}(?:(?:-[ \t]*)+|(?:\*[ \t]*)+|(?:_[ \t]*)+|=+)\s*$/;
const HTML_INI = /^\s{0,3}<[A-Za-z\/!?]/;
const CELDA = /(?<!\\)\|/;

function abrirValla(line) {
  const m = line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);
  if (!m || (m[1][0] === "`" && m[2].includes("`"))) return null;
  return { ch: m[1][0], len: m[1].length };
}

function cierraValla(line, valla) {
  const m = line.match(/^\s{0,3}(`{3,}|~{3,})[ \t\r]*$/);
  return Boolean(m && m[1][0] === valla.ch && m[1].length >= valla.len);
}

// Recorre body fuera de bloques ``` / ~~~ y separa bloques de párrafo, líneas ATX/corte y celdas de tabla ("|").
function recorrerFueraDeCodigo(body, alBloque, alCelda) {
  const out = [];
  let bloque = [];
  const cerrar = () => {
    if (bloque.length) out.push(alBloque(bloque.join("\n")));
    bloque = [];
  };
  let valla = null;
  for (const line of body.split("\n")) {
    if (valla) {
      if (cierraValla(line, valla)) valla = null;
      out.push(line);
    } else {
      const abre = abrirValla(line);
      if (abre) {
        cerrar();
        valla = abre;
        out.push(line);
      } else if (line.trim() === "") {
        cerrar();
        out.push(line);
      } else if (CORTE.test(line)) {
        cerrar();
        out.push(alBloque(line));
      } else if (CELDA.test(line)) {
        cerrar();
        out.push(line.split(CELDA).map(alCelda).join("|"));
      } else if (ATX.test(line)) {
        cerrar();
        out.push(alBloque(line));
      } else if (HTML_INI.test(line)) {
        cerrar();
        bloque.push(line);
      } else {
        if (ITEM.test(line)) cerrar();
        bloque.push(line);
      }
    }
  }
  cerrar();
  return out.join("\n");
}

// Aplica fn solo al texto que no está en bloques ``` / ~~~ ni en `código en línea`. Los spans no cruzan bloques: cortan
// una línea vacía, un encabezado ATX, un marcador de lista o cita y una línea con "|" sin escapar (tabla, por celdas).
export function outsideCode(body, fn) {
  const aplicar = (texto) => conSpans(texto, (trozo) => fn(trozo));
  return recorrerFueraDeCodigo(body, aplicar, aplicar);
}

// Las wikis son Markdown puro (la auditoría no encontró HTML incrustado). Todo nodo HTML (bloque o en línea) que ve el
// parser de Astro (satteri, GFM) se escapa y se muestra como texto: así nadie mete <script>, <iframe> o formularios en
// el portal desde un repo. La CSP del sitio es la segunda barrera.
const PARSE = { features: { gfm: true, frontmatter: false } };
const MAX_PASADAS = 50;

function rangosHtml(md) {
  const rangos = [];
  const rec = (n) => {
    if (!n || typeof n !== "object") return;
    if (n.type === "html" && n.position) rangos.push([n.position.start.offset, n.position.end.offset]);
    if (Array.isArray(n.children)) n.children.forEach(rec);
  };
  rec(markdownToMdast(md, PARSE));
  return rangos;
}

export function neutralizeHtml(body) {
  let md = String(body);
  for (let i = 0; i < MAX_PASADAS; i++) {
    const rangos = rangosHtml(md).sort((a, b) => b[0] - a[0]);
    if (!rangos.length) return md;
    let cambio = false;
    for (const [ini, fin] of rangos) {
      const trozo = md.slice(ini, fin);
      const nuevo = trozo.replace(/</g, "&lt;");
      if (nuevo !== trozo) {
        md = md.slice(0, ini) + nuevo + md.slice(fin);
        cambio = true;
      }
    }
    if (!cambio) break;
  }
  return md.replace(/</g, "&lt;");
}

// Los estados de la wiki —palabras en negrita al inicio de celda o leyenda (**En uso**, **Legado**, **Sin uso**,
// **Falta**) y los emojis viejos— se vuelven íconos del portal (mismos colores que el grafo); el texto que sigue ya
// explica el estado, así que el ícono solo lleva el nombre como aria-label/title. Va después de neutralizeHtml: este
// HTML lo genera el portal, no el repo.
const STATUS_EMOJI = { "✅": ["en_uso", "En uso"], "🟡": ["legado", "Legado"], "⚪": ["sin_uso", "Sin uso"], "❌": ["roto", "Roto"] };
const STATUS_TEXTO = { "En uso": "en_uso", Legado: "legado", "Sin uso": "sin_uso", Falta: "roto" };
const RE_EMOJI = /(✅|🟡|⚪|❌)️?/gu;
const RE_CELDA_ESTADO = /^([ \t]*)\*\*(En uso|Legado|Sin uso|Falta)\*\*(?!\*)/;
const RE_LEYENDA_INI = /^([ \t]{0,3}(?:[-*+][ \t]+)?)\*\*(En uso|Legado|Sin uso|Falta)\*\*:/;
const RE_LEYENDA_SIG = / · \*\*(En uso|Legado|Sin uso|Falta)\*\*:/g;
const iconoEstado = (clase, etiqueta) =>
  `<span class="st st-${clase}" role="img" aria-label="${etiqueta}" title="${etiqueta}"></span>`;
const reemplazarEmojis = (texto) => texto.replace(RE_EMOJI, (_, e) => iconoEstado(STATUS_EMOJI[e][0], STATUS_EMOJI[e][1]));

function badgesEnCelda(celda) {
  return conSpans(celda, (trozo, ini) => {
    const s = ini === 0 ? trozo.replace(RE_CELDA_ESTADO, (_, pre, w) => `${pre}${iconoEstado(STATUS_TEXTO[w], w)}`) : trozo;
    return reemplazarEmojis(s);
  });
}

function badgesEnBloque(texto) {
  let enLeyenda = false;
  let prevEnd = 0;
  return conSpans(texto, (trozo, ini) => {
    if (ini > prevEnd && texto.slice(prevEnd, ini).includes("\n")) enLeyenda = false;
    prevEnd = ini + trozo.length;
    const partes = trozo.split("\n");
    for (let p = 0; p < partes.length; p++) {
      let s = partes[p];
      if (p > 0 || ini === 0 || texto[ini - 1] === "\n") {
        enLeyenda = RE_LEYENDA_INI.test(s);
        if (enLeyenda) s = s.replace(RE_LEYENDA_INI, (_, pre, w) => `${pre}${iconoEstado(STATUS_TEXTO[w], w)}`);
      }
      if (enLeyenda) s = s.replace(RE_LEYENDA_SIG, (_, w) => ` · ${iconoEstado(STATUS_TEXTO[w], w)}`);
      partes[p] = reemplazarEmojis(s);
    }
    return partes.join("\n");
  });
}

export function statusBadges(body) {
  return recorrerFueraDeCodigo(String(body), badgesEnBloque, badgesEnCelda);
}
