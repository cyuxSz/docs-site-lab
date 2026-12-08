// Quita los comentarios (`// …` y `/* … */`) de un fuente JS/TS para que las guardas estructurales miren solo el
// código: un comentario no puede satisfacer una guarda positiva ni esquivar una negativa. Respeta cadenas ('…', "…"),
// plantillas (`…${…}…`, con anidamiento) y literales de regex, así que `"https://…"` o `/\/\//` no se recortan.
// Los saltos de línea de los comentarios se conservan para no juntar líneas.
const ANTES_DE_REGEX = new Set(["", "(", ",", "=", ":", "[", "!", "&", "|", "?", "{", "}", ";", "+", "-", "*", "%", "<", ">", "~", "^"]);
const PALABRAS_ANTES_DE_REGEX = /(?:^|[^\w$])(?:return|typeof|instanceof|in|of|new|delete|void|throw|case|do|else|yield|await)$/;

export function sinComentarios(src) {
  let out = "";
  let i = 0;
  const n = src.length;
  // Pila de profundidad de llaves dentro de ${…} de plantillas abiertas.
  const plantillas = [];
  const ultimoSignificativo = () => out.trimEnd();
  const leerCadena = (q) => {
    let s = src[i++];
    while (i < n && src[i] !== q) {
      if (src[i] === "\\") s += src[i++];
      if (src[i] === "\n" && q !== "`") break;
      s += src[i++] ?? "";
    }
    if (i < n) s += src[i++];
    return s;
  };
  // Lee el tramo de plantilla desde la posición actual hasta el cierre ` o hasta ${ (que abre código).
  const leerTramoPlantilla = () => {
    let s = "";
    while (i < n) {
      const c = src[i];
      if (c === "\\") {
        s += c + (src[i + 1] ?? "");
        i += 2;
        continue;
      }
      if (c === "`") {
        s += c;
        i++;
        return { s, abre: false };
      }
      if (c === "$" && src[i + 1] === "{") {
        s += "${";
        i += 2;
        return { s, abre: true };
      }
      s += c;
      i++;
    }
    return { s, abre: false };
  };
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === "/" && d === "/") {
      while (i < n && src[i] !== "\n") i++;
      continue;
    }
    // Sin */ de cierre no es un comentario (p. ej. una regex mal detectada): se deja como código para no tragarse el resto.
    if (c === "/" && d === "*" && src.indexOf("*/", i + 2) >= 0) {
      const fin = src.indexOf("*/", i + 2);
      out += src.slice(i, fin + 2).replace(/[^\n]/g, "") || " ";
      i = fin + 2;
      continue;
    }
    if (c === '"' || c === "'") {
      out += leerCadena(c);
      continue;
    }
    if (c === "`") {
      out += c;
      i++;
      const { s, abre } = leerTramoPlantilla();
      out += s;
      if (abre) plantillas.push(0);
      continue;
    }
    if (plantillas.length) {
      if (c === "{") plantillas[plantillas.length - 1]++;
      if (c === "}") {
        if (plantillas[plantillas.length - 1] === 0) {
          plantillas.pop();
          out += c;
          i++;
          const { s, abre } = leerTramoPlantilla();
          out += s;
          if (abre) plantillas.push(0);
          continue;
        }
        plantillas[plantillas.length - 1]--;
      }
    }
    if (c === "/") {
      const previo = ultimoSignificativo();
      if (ANTES_DE_REGEX.has(previo.slice(-1)) || PALABRAS_ANTES_DE_REGEX.test(previo)) {
        // Literal de regex: hasta la / de cierre sin escapar y fuera de [clase].
        let s = src[i++];
        let enClase = false;
        while (i < n && src[i] !== "\n") {
          const r = src[i];
          if (r === "\\") {
            s += r + (src[i + 1] ?? "");
            i += 2;
            continue;
          }
          if (r === "[") enClase = true;
          else if (r === "]") enClase = false;
          else if (r === "/" && !enClase) {
            s += r;
            i++;
            break;
          }
          s += r;
          i++;
        }
        out += s;
        continue;
      }
    }
    out += c;
    i++;
  }
  return out;
}
