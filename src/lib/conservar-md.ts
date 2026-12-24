// Editar una página de la wiki sin estropear lo que no se tocó. El editor visual reescribe el Markdown a su manera (viñetas,
// relleno de tablas, escapes): aquí se compara lo que dio al abrir con lo que da al terminar, y cada bloque o línea que no
// cambió vuelve con sus bytes originales. Lo que el editor no sabe representar se edita como texto. Sin DOM.
import { crearLector } from "./bloques-md.ts";
import { calcularDiffLineas } from "./editor-diff.ts";

export interface Partes {
  bom: string;
  cabecera: string; // encabezado YAML con sus «---» y los saltos que lo siguen; vacío si no hay
  cuerpo: string;
}

const aLf = (t: string) => t.replace(/\r\n?/g, "\n");

// Separa el encabezado YAML del cuerpo, con los saltos de línea ya en \n.
export function partir(md: string): Partes {
  const bom = md.startsWith("\ufeff") ? "\ufeff" : "";
  const texto = aLf(md.slice(bom.length));
  const m = /^---[ \t]*\n(?:[\s\S]*?\n)?---[ \t]*(?:\n+|$)/.exec(texto);
  // Un «---» que no encierra campos es una raya: se queda en el cuerpo.
  const cabecera = m && /^[\w-]+:(\s|$)/m.test(m[0]) ? m[0] : "";
  return { bom, cabecera, cuerpo: texto.slice(cabecera.length) };
}

interface Bloque {
  tipo: string;
  texto: string; // sin los saltos del final
  saltos: string;
}
interface Bloques {
  inicio: string; // líneas en blanco antes del primer bloque
  lista: Bloque[];
}

const marcado = crearLector();
// null si las piezas no suman exactamente el texto: sin eso no se puede devolver byte por byte.
function bloquesDe(md: string): Bloques | null {
  let inicio = "";
  const lista: Bloque[] = [];
  let suma = "";
  for (const t of marcado.lexer(md)) {
    suma += t.raw;
    if (t.type === "space") {
      if (lista.length) lista[lista.length - 1].saltos += t.raw;
      else inicio += t.raw;
      continue;
    }
    const texto = t.raw.replace(/\n+$/, "");
    lista.push({ tipo: t.type, texto, saltos: t.raw.slice(texto.length) });
  }
  return suma === md ? { inicio, lista } : null;
}

// Lo que se lee, sin importar cómo está escrito.
const lectura = (md: string) => (marcado.parse(md) as string).replace(/\s+/g, " ").replace(/> </g, "><").trim();

// ¿El editor visual entendió la página? `inicial` es lo que devuelve recién abierta. Cada bloque tiene que decir lo mismo.
export function representable(cuerpo: string, inicial: string): boolean {
  const a = bloquesDe(aLf(cuerpo));
  const b = bloquesDe(inicial);
  if (!a || !b || a.lista.length !== b.lista.length) return false;
  if (a.lista.some((x, i) => x.tipo !== b.lista[i].tipo || x.tipo === "def")) return false;
  return lectura(cuerpo) === lectura(inicial);
}

type Op = { tipo: "igual" | "baja" | "alta"; a: number; b: number };
const MAX_CELDAS = 4_000_000;

// Diferencia entre dos listas de textos, con los índices de cada lado.
function comparar(a: string[], b: string[]): Op[] {
  let ini = 0;
  while (ini < a.length && ini < b.length && a[ini] === b[ini]) ini++;
  let fin = 0;
  while (fin < a.length - ini && fin < b.length - ini && a[a.length - 1 - fin] === b[b.length - 1 - fin]) fin++;
  const ops: Op[] = [];
  for (let i = 0; i < ini; i++) ops.push({ tipo: "igual", a: i, b: i });
  const ma = a.slice(ini, a.length - fin);
  const mb = b.slice(ini, b.length - fin);
  if (ma.length && mb.length && ma.length * mb.length <= MAX_CELDAS) {
    // calcularDiffLineas trabaja con líneas: cada texto distinto se cambia por un número.
    const ids = new Map<string, number>();
    const num = (t: string) => ids.get(t) ?? (ids.set(t, ids.size), ids.size - 1);
    for (const l of calcularDiffLineas(ma.map(num).join("\n"), mb.map(num).join("\n")).lineas) {
      ops.push({ tipo: l.tipo, a: ini + (l.lineaAntes ?? 0) - 1, b: ini + (l.lineaDespues ?? 0) - 1 });
    }
  } else {
    ma.forEach((_, i) => ops.push({ tipo: "baja", a: ini + i, b: -1 }));
    mb.forEach((_, i) => ops.push({ tipo: "alta", a: -1, b: ini + i }));
  }
  for (let i = fin; i > 0; i--) ops.push({ tipo: "igual", a: a.length - i, b: b.length - i });
  return ops;
}

// Une cada bloque nuevo con el original del que sale: el igual, o el que ocupa su mismo lugar entre dos iguales.
function parejas(ops: Op[], total: number): number[] {
  const par = Array<number>(total).fill(-1);
  let bajas: number[] = [];
  let altas: number[] = [];
  const cerrar = () => {
    if (bajas.length === altas.length) altas.forEach((b, i) => (par[b] = bajas[i]));
    bajas = [];
    altas = [];
  };
  for (const op of ops) {
    if (op.tipo === "igual") {
      cerrar();
      par[op.b] = op.a;
    } else if (op.tipo === "baja") bajas.push(op.a);
    else altas.push(op.b);
  }
  cerrar();
  return par;
}

// Dentro de un bloque que sí cambió (una lista, una tabla), las líneas que no cambiaron vuelven a su forma original y las
// que cambiaron usan la viñeta que ya tenía la lista.
function porLineas(original: string, inicial: string, actual: string): string {
  const o = original.split("\n");
  const i = inicial.split("\n");
  if (o.length !== i.length) return actual;
  const a = actual.split("\n");
  const vineta = /^\s*([*+])\s/m.exec(original)?.[1];
  const par = Array<number>(a.length).fill(-1);
  for (const op of comparar(i, a)) if (op.tipo === "igual") par[op.b] = op.a;
  const salida = a.map((l, n) => (par[n] >= 0 ? o[par[n]] : vineta ? l.replace(/^(\s*)-(\s)/, `$1${vineta}$2`) : l)).join("\n");
  return lectura(salida) === lectura(actual) ? salida : actual;
}

export interface Conservado {
  md: string;
  exacto: boolean; // false: no se pudo separar lo que no se tocó y va el Markdown del editor
}

// Cuerpo que se guarda. `inicial` y `actual` son lo que devolvió el editor al abrir y ahora; `origen`, el original.
export function conservar(origen: string, inicial: string, actual: string): Conservado {
  if (actual === inicial) return { md: origen, exacto: true };
  const o = bloquesDe(aLf(origen));
  const i = bloquesDe(inicial);
  const a = bloquesDe(actual);
  if (!o || !i || !a || o.lista.length !== i.lista.length) return { md: actual, exacto: false };
  const ops = comparar(i.lista.map((b) => b.texto), a.lista.map((b) => b.texto));
  const par = parejas(ops, a.lista.length);
  const iguales = new Set(ops.filter((x) => x.tipo === "igual").map((x) => x.b));
  let md = o.inicio;
  a.lista.forEach((b, n) => {
    const k = par[n];
    md += iguales.has(n) ? o.lista[k].texto : k >= 0 && o.lista[k].tipo === b.tipo ? porLineas(o.lista[k].texto, i.lista[k].texto, b.texto) : b.texto;
    const ultimo = n === a.lista.length - 1;
    const seguidos = k >= 0 && (ultimo ? k === o.lista.length - 1 : par[n + 1] === k + 1);
    md += seguidos ? o.lista[k].saltos : ultimo ? "\n" : "\n\n";
  });
  return lectura(md) === lectura(actual) ? { md, exacto: true } : { md: actual, exacto: false };
}

// Devuelve a cada línea que no cambió su salto original (\r\n, \n o \r); las nuevas usan el más común. Un <textarea> y el
// editor visual solo dan \n.
export function restaurarSaltos(origen: string, editado: string): string {
  if (!origen.includes("\r")) return editado;
  const saltos = origen.match(/\r\n|\r|\n/g) ?? [];
  const cuenta = (s: string) => saltos.filter((x) => x === s).length;
  const comun = ["\r\n", "\n", "\r"].reduce((m, s) => (cuenta(s) > cuenta(m) ? s : m));
  const nuevas = editado.split("\n");
  const propio = Array<string>(nuevas.length).fill(comun);
  for (const op of comparar(origen.split(/\r\n|\r|\n/), nuevas)) if (op.tipo === "igual") propio[op.b] = saltos[op.a] ?? comun;
  return nuevas.map((l, n) => (n < nuevas.length - 1 ? l + propio[n] : l)).join("");
}

// Página completa lista para enviar, a partir del encabezado y el cuerpo en \n.
export const unir = (origen: string, { bom, cabecera, cuerpo }: Partes): string => bom + restaurarSaltos(origen.slice(bom.length), cabecera + cuerpo);
