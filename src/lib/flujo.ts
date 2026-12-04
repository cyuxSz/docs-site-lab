// Bloque ```flujo: una conexión por línea (`A -> B: sync`, `B -> C, D, E`). Módulo puro, sin dependencias ni DOM global: el
// documento llega por parámetro y el SVG se construye solo con createElementNS, setAttribute (valores calculados) y textContent.
// El texto del usuario únicamente llega como nodo de texto: nunca a un atributo ni a un id.
export type Flujo = { nodos: string[]; lineas: { de: string; a: string[]; etiqueta?: string }[] };

const MAX_LINEAS = 16;
const MAX_NODOS = 16;
const MAX_DESTINOS = 6;
const MAX_NOMBRE = 28;
const MAX_ETIQUETA = 20;

const cuenta = (s: string) => Array.from(s).length;

export function parsearFlujo(texto: unknown): Flujo | null {
  if (typeof texto !== "string") return null;
  const nodos: string[] = [];
  const lineas: Flujo["lineas"] = [];
  for (const cruda of texto.split(/\r\n|\r|\n/)) {
    const linea = cruda.trim();
    if (!linea) continue;
    const flecha = linea.indexOf("->");
    if (flecha < 0) return null;
    const de = linea.slice(0, flecha).trim();
    let resto = linea.slice(flecha + 2);
    let etiqueta = "";
    const dosPuntos = resto.indexOf(":");
    if (dosPuntos >= 0) {
      etiqueta = resto.slice(dosPuntos + 1).trim();
      resto = resto.slice(0, dosPuntos);
    }
    if (!de || /[:,]/.test(de) || cuenta(de) > MAX_NOMBRE || cuenta(etiqueta) > MAX_ETIQUETA) return null;
    if (resto.includes("->")) return null;
    const a = resto.split(",").map((s) => s.trim());
    if (a.length > MAX_DESTINOS) return null;
    for (const d of a) if (!d || d === de || cuenta(d) > MAX_NOMBRE) return null;
    if (new Set(a).size !== a.length) return null;
    if (lineas.length >= MAX_LINEAS) return null;
    for (const n of [de, ...a]) if (!nodos.includes(n)) nodos.push(n);
    if (nodos.length > MAX_NODOS) return null;
    lineas.push(etiqueta ? { de, a, etiqueta } : { de, a });
  }
  return lineas.length ? { nodos, lineas } : null;
}

const NS = "http://www.w3.org/2000/svg";
const PAD = 16;
const ALTO = 40;
const SEP = 24;
const HUECO_MIN = 72;
const ANCHO_MIN = 96;
const ANCHO_MAX = 320;
const SALIDA = 44;
const MARGEN_LETRA = 6.6;
let instancias = 0;

const fmt = (n: number) => String(Math.round(n * 10) / 10);
const anchoCaja = (nombre: string) => Math.min(ANCHO_MAX, Math.max(ANCHO_MIN, cuenta(nombre) * 8 + 28));
const segundos = (n: number) => `${+n.toFixed(6)}s`;

export function construirFlujo(doc: Document, datos: Flujo): SVGSVGElement {
  const id = ++instancias;
  const idTitulo = `flujo-t${id}`;
  const idDesc = `flujo-d${id}`;
  const idPunta = `flujo-m${id}`;

  // Capas: un origen nuevo va a la 0 y un destino nuevo a la de su origen + 1; lo ya colocado no se mueve.
  const capaDe = new Map<string, number>();
  const capas: string[][] = [];
  const colocar = (nombre: string, capa: number) => {
    capaDe.set(nombre, capa);
    (capas[capa] ??= []).push(nombre);
  };
  for (const l of datos.lineas) {
    if (!capaDe.has(l.de)) colocar(l.de, 0);
    for (const a of l.a) if (!capaDe.has(a)) colocar(a, (capaDe.get(l.de) as number) + 1);
  }

  // Huecos entre capas: los justos para que quepan las etiquetas de los cables que salen de la capa.
  const anchos = capas.map((c) => Math.max(...c.map(anchoCaja)));
  const huecos = capas.map((_, k) => {
    let mayor = 0;
    for (const l of datos.lineas) if (l.etiqueta && capaDe.get(l.de) === k) mayor = Math.max(mayor, cuenta(l.etiqueta));
    return Math.max(HUECO_MIN, Math.ceil(mayor * MARGEN_LETRA) + 28);
  });
  const xCapa: number[] = [];
  let x = PAD;
  capas.forEach((_, k) => {
    xCapa[k] = x;
    x += anchos[k] + huecos[k];
  });
  const altoCapa = (c: string[]) => c.length * ALTO + (c.length - 1) * SEP;
  const maximo = Math.max(...capas.map(altoCapa));
  const caja = new Map<string, { x: number; y: number; w: number; h: number }>();
  capas.forEach((c, k) => {
    const y0 = PAD + (maximo - altoCapa(c)) / 2;
    c.forEach((nombre, fila) => caja.set(nombre, { x: xCapa[k], y: y0 + fila * (ALTO + SEP), w: anchoCaja(nombre), h: ALTO }));
  });
  const fondoCajas = PAD + maximo;

  // Cables: hacia delante, curva en S de lado a lado; dentro de la misma capa, curva por la derecha; hacia atrás, por debajo.
  type Cable = { d: string; linea: number; etiqueta?: { x: number; y: number; ancla: string } };
  const cables: Cable[] = [];
  let derecha = 0;
  let abajo = fondoCajas;
  let mismas = 0;
  let atras = 0;
  datos.lineas.forEach((l, i) => {
    const o = caja.get(l.de) as { x: number; y: number; w: number; h: number };
    for (const nombre of l.a) {
      const t = caja.get(nombre) as { x: number; y: number; w: number; h: number };
      const co = capaDe.get(l.de) as number;
      const ct = capaDe.get(nombre) as number;
      const yo = o.y + o.h / 2;
      const yt = t.y + t.h / 2;
      if (ct > co) {
        const x1 = o.x + o.w;
        const xm = (x1 + t.x) / 2;
        cables.push({ d: `M${fmt(x1)},${fmt(yo)} C${fmt(xm)},${fmt(yo)} ${fmt(xm)},${fmt(yt)} ${fmt(t.x)},${fmt(yt)}`, linea: i, etiqueta: { x: xm, y: (yo + yt) / 2 - 7, ancla: "middle" } });
      } else if (ct === co) {
        const salida = SALIDA + 14 * mismas++;
        const x1 = o.x + o.w;
        const x2 = t.x + t.w;
        const pico = (x1 + x2) / 2 + (3 * salida) / 4;
        cables.push({ d: `M${fmt(x1)},${fmt(yo)} C${fmt(x1 + salida)},${fmt(yo)} ${fmt(x2 + salida)},${fmt(yt)} ${fmt(x2)},${fmt(yt)}`, linea: i, etiqueta: { x: pico + 6, y: (yo + yt) / 2 + 4, ancla: "start" } });
        derecha = Math.max(derecha, pico + 6 + (l.etiqueta ? cuenta(l.etiqueta) * MARGEN_LETRA : 0));
      } else {
        const profundo = 22 + 16 * atras++;
        const x1 = o.x + o.w / 2;
        const x2 = t.x + t.w / 2;
        const yb = fondoCajas + profundo * 1.4;
        const pico = (o.y + o.h + t.y + t.h) / 8 + 0.75 * yb;
        cables.push({ d: `M${fmt(x1)},${fmt(o.y + o.h)} C${fmt(x1)},${fmt(yb)} ${fmt(x2)},${fmt(yb)} ${fmt(x2)},${fmt(t.y + t.h)}`, linea: i, etiqueta: { x: (x1 + x2) / 2, y: pico - 6, ancla: "middle" } });
        abajo = Math.max(abajo, pico);
      }
    }
  });
  const ancho = Math.ceil(Math.max(x - huecos[huecos.length - 1], derecha) + PAD);
  const alto = Math.ceil(abajo + PAD);

  const svg = doc.createElementNS(NS, "svg") as SVGSVGElement;
  svg.setAttribute("role", "img");
  svg.setAttribute("viewBox", `0 0 ${ancho} ${alto}`);
  svg.setAttribute("width", String(ancho));
  svg.setAttribute("height", String(alto));
  svg.setAttribute("aria-labelledby", `${idTitulo} ${idDesc}`);

  const titulo = doc.createElementNS(NS, "title");
  titulo.setAttribute("id", idTitulo);
  titulo.textContent = "Diagrama de flujo";
  const lista = (a: string[]) => (a.length > 1 ? `${a.slice(0, -1).join(", ")} y ${a[a.length - 1]}` : a[0]);
  const desc = doc.createElementNS(NS, "desc");
  desc.setAttribute("id", idDesc);
  desc.textContent = datos.lineas.map((l) => `${l.de} envía a ${lista(l.a)}${l.etiqueta ? ` (${l.etiqueta})` : ""}.`).join(" ");
  svg.append(titulo, desc);

  const defs = doc.createElementNS(NS, "defs");
  const punta = doc.createElementNS(NS, "marker");
  punta.setAttribute("id", idPunta);
  punta.setAttribute("viewBox", "0 0 10 10");
  punta.setAttribute("refX", "10");
  punta.setAttribute("refY", "5");
  punta.setAttribute("markerWidth", "9");
  punta.setAttribute("markerHeight", "9");
  punta.setAttribute("markerUnits", "userSpaceOnUse");
  punta.setAttribute("orient", "auto");
  const forma = doc.createElementNS(NS, "path");
  forma.setAttribute("d", "M0,0 L10,5 L0,10 z");
  punta.append(forma);
  defs.append(punta);
  svg.append(defs);

  // Chispas por turnos: uno por línea (los cables de un abanico salen a la vez); la animación vive en mermaid-chispa.css.
  const n = datos.lineas.length;
  const ciclo = Math.max(4.8, n * 0.6);
  for (const c of cables) {
    const cable = doc.createElementNS(NS, "path");
    cable.setAttribute("class", "flujo-cable");
    cable.setAttribute("d", c.d);
    cable.setAttribute("marker-end", `url(#${idPunta})`);
    const chispa = doc.createElementNS(NS, "path");
    chispa.setAttribute("class", "chispa");
    chispa.setAttribute("d", c.d);
    chispa.setAttribute("pathLength", "100");
    chispa.setAttribute("aria-hidden", "true");
    chispa.setAttribute("style", `--chispa-aristas:${n};--chispa-ciclo:${segundos(ciclo)};--chispa-retardo:${segundos((c.linea * ciclo) / n)}`);
    svg.append(cable, chispa);
  }

  for (const nombre of datos.nodos) {
    const r = caja.get(nombre) as { x: number; y: number; w: number; h: number };
    const g = doc.createElementNS(NS, "g");
    g.setAttribute("class", "flujo-caja");
    const rect = doc.createElementNS(NS, "rect");
    rect.setAttribute("x", fmt(r.x));
    rect.setAttribute("y", fmt(r.y));
    rect.setAttribute("width", fmt(r.w));
    rect.setAttribute("height", fmt(r.h));
    rect.setAttribute("rx", "6");
    const texto = doc.createElementNS(NS, "text");
    texto.setAttribute("x", fmt(r.x + r.w / 2));
    texto.setAttribute("y", fmt(r.y + r.h / 2));
    texto.setAttribute("text-anchor", "middle");
    texto.setAttribute("dominant-baseline", "central");
    texto.textContent = nombre;
    g.append(rect, texto);
    svg.append(g);
  }

  // Etiquetas encima del punto medio del cable (sin fondo), una por cable de una línea con etiqueta.
  for (const c of cables) {
    const etiqueta = datos.lineas[c.linea].etiqueta;
    if (!etiqueta || !c.etiqueta) continue;
    const t = doc.createElementNS(NS, "text");
    t.setAttribute("class", "flujo-etiqueta");
    t.setAttribute("x", fmt(c.etiqueta.x));
    t.setAttribute("y", fmt(c.etiqueta.y));
    t.setAttribute("text-anchor", c.etiqueta.ancla);
    t.textContent = etiqueta;
    svg.append(t);
  }
  return svg;
}
