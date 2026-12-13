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
const LETRA = 7;
let instancias = 0;

const fmt = (n: number) => String(Math.round(n * 10) / 10);
const anchoCaja = (nombre: string) => Math.min(ANCHO_MAX, Math.max(ANCHO_MIN, cuenta(nombre) * 9 + 28));
type Bezier = number[];
const trazo = (p: Bezier) => `M${fmt(p[0])},${fmt(p[1])} C${fmt(p[2])},${fmt(p[3])} ${fmt(p[4])},${fmt(p[5])} ${fmt(p[6])},${fmt(p[7])}`;
const muestrear = (p: Bezier, n = 24): number[][] => {
  const salida: number[][] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    const a = u * u * u;
    const b = 3 * u * u * t;
    const c = 3 * u * t * t;
    const e = t * t * t;
    salida.push([a * p[0] + b * p[2] + c * p[4] + e * p[6], a * p[1] + b * p[3] + c * p[5] + e * p[7]]);
  }
  return salida;
};
const cruza = (p: Bezier, cajas: { x: number; y: number; w: number; h: number }[], margen: number) =>
  muestrear(p).some(([px, py]) => cajas.some((r) => px > r.x - margen && px < r.x + r.w + margen && py > r.y - margen && py < r.y + r.h + margen));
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

  // Filas (centradas en vertical por capa) y huecos entre capas: los justos para que quepan las etiquetas de los cables que
  // salen de la capa (siempre centradas en el hueco).
  const altoCapa = (c: string[]) => c.length * ALTO + (c.length - 1) * SEP;
  const maximo = Math.max(...capas.map(altoCapa));
  const y0 = new Map<string, number>();
  capas.forEach((c) => c.forEach((nombre, fila) => y0.set(nombre, PAD + (maximo - altoCapa(c)) / 2 + fila * (ALTO + SEP))));
  const anchos = capas.map((c) => Math.max(...c.map(anchoCaja)));
  const huecos = capas.map((_, k) => {
    let necesario = HUECO_MIN;
    for (const l of datos.lineas) {
      if (!l.etiqueta || capaDe.get(l.de) !== k) continue;
      const w = cuenta(l.etiqueta) * LETRA;
      for (const a of l.a) {
        const adelante = (capaDe.get(a) as number) > k;
        const plano = Math.abs((y0.get(a) as number) - (y0.get(l.de) as number)) < 1;
        necesario = Math.max(necesario, Math.ceil(adelante ? (plano ? w + 12 : w + 24) : w + 28));
      }
    }
    return necesario;
  });
  const xCapa: number[] = [];
  let x = PAD;
  capas.forEach((_, k) => {
    xCapa[k] = x;
    x += anchos[k] + huecos[k];
  });
  const finCajas = x - huecos[huecos.length - 1];

  type Rect = { x: number; y: number; w: number; h: number };
  type Etiqueta = { x: number; y: number; ancla: string };
  type Cable = { d: string; p: number[]; linea: number; etiqueta?: Etiqueta; inclinado?: boolean; revisar?: boolean };
  // Todo el trazado se calcula con un desplazamiento vertical: si un arco sale por arriba, se vuelve a calcular bajando el dibujo.
  const disponer = (dy: number) => {
    const caja = new Map<string, Rect>();
    capas.forEach((c, k) => c.forEach((nombre) => caja.set(nombre, { x: xCapa[k], y: (y0.get(nombre) as number) + dy, w: anchoCaja(nombre), h: ALTO })));
    const fondoCajas = PAD + maximo + dy;
    const cables: Cable[] = [];
    let derecha = 0;
    let abajo = fondoCajas;
    let arriba = Infinity;
    let mismas = 0;
    let atras = 0;
    datos.lineas.forEach((l, i) => {
      const o = caja.get(l.de) as Rect;
      for (const nombre of l.a) {
        const t = caja.get(nombre) as Rect;
        const co = capaDe.get(l.de) as number;
        const ct = capaDe.get(nombre) as number;
        const yo = o.y + o.h / 2;
        const yt = t.y + t.h / 2;
        if (ct > co) {
          const x1 = o.x + o.w;
          const xm = (x1 + t.x) / 2;
          const ym = (yo + yt) / 2;
          let p = [x1, yo, xm, yo, xm, yt, t.x, yt];
          let etiqueta: Etiqueta | undefined = Math.abs(yo - yt) < 1 ? { x: xm, y: ym - 7, ancla: "middle" } : undefined;
          // Un cable que salta capas y cruzaría una caja ajena la rodea por arriba.
          const ajenas = [...caja.values()].filter((r) => r !== o && r !== t);
          if (ct - co > 1 && cruza(p, ajenas, 8)) {
            const k = (t.x - x1) / 3;
            let yc = Math.min(yo, yt) - 20;
            p = [x1, yo, x1 + k, yc, t.x - k, yc, t.x, yt];
            for (let n = 0; n < 60 && cruza(p, ajenas, 8); n++) p = [x1, yo, x1 + k, (yc -= 10), t.x - k, yc, t.x, yt];
            const pico = muestrear(p).reduce((a, b) => (b[1] < a[1] ? b : a));
            etiqueta = { x: pico[0], y: pico[1] - 8, ancla: "middle" };
          }
          for (const q of muestrear(p)) arriba = Math.min(arriba, q[1]);
          // Un cable recto que salta capas puede pasar por un hueco entre cajas: su etiqueta se revisa contra ellas.
          const revisar = !!etiqueta && ct - co > 1 && !!l.etiqueta && (() => {
            const w = cuenta(l.etiqueta as string) * LETRA;
            const r = { x: (etiqueta as Etiqueta).x - w / 2, y: (etiqueta as Etiqueta).y - 14, w, h: 16 };
            return ajenas.some((b) => r.x < b.x + b.w && b.x < r.x + r.w && r.y < b.y + b.h && b.y < r.y + r.h);
          })();
          cables.push({ d: trazo(p), p, linea: i, etiqueta, inclinado: !etiqueta, revisar });
        } else if (ct === co) {
          const salida = SALIDA + 14 * mismas++;
          const x1 = o.x + o.w;
          const x2 = t.x + t.w;
          const pico = (x1 + x2) / 2 + (3 * salida) / 4;
          const p = [x1, yo, x1 + salida, yo, x2 + salida, yt, x2, yt];
          cables.push({ d: trazo(p), p, linea: i, etiqueta: { x: pico + 6, y: (yo + yt) / 2 + 4, ancla: "start" } });
          derecha = Math.max(derecha, pico + 6 + (l.etiqueta ? cuenta(l.etiqueta) * LETRA : 0));
        } else {
          const profundo = 22 + 16 * atras++;
          const x1 = o.x + o.w / 2;
          const x2 = t.x + t.w / 2;
          const yb = fondoCajas + profundo * 1.4;
          const pico = (o.y + o.h + t.y + t.h) / 8 + 0.75 * yb;
          const p = [x1, o.y + o.h, x1, yb, x2, yb, x2, t.y + t.h];
          cables.push({ d: trazo(p), p, linea: i, etiqueta: { x: (x1 + x2) / 2, y: pico - 6, ancla: "middle" } });
          abajo = Math.max(abajo, pico);
        }
      }
    });
    // Etiquetas de los cables inclinados: centradas en el hueco y fuera de la franja vertical de la curva. Primero el lado exterior
    // del destino, después el del origen; vale el primero que no toque ningún cable, caja ni etiqueta y quepa; si no, el del destino.
    const rectDe = (e: Etiqueta, texto: string): Rect => {
      const w = cuenta(texto) * LETRA;
      return { x: e.ancla === "start" ? e.x : e.ancla === "end" ? e.x - w : e.x - w / 2, y: e.y - 14, w, h: 16 };
    };
    const choca = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    const puntos = cables.flatMap((c) => muestrear(c.p, 48));
    const otras = [...caja.values()];
    const puestas: Rect[] = [];
    for (const c of cables) {
      const texto = datos.lineas[c.linea].etiqueta;
      if (texto && c.etiqueta && !c.revisar) puestas.push(rectDe(c.etiqueta, texto));
    }
    // Cable recto que salta capas: la etiqueta busca un tramo sin cajas, primero el hueco tras el origen y el previo al destino, y al final bajo el cable.
    const huecosLibres = (cb: Cable, xmedio: number, y: number): Etiqueta[] => {
      const o = cb.p[0], d = cb.p[6];
      const ks = capas.map((_, k) => k).filter((k) => xCapa[k] > o && xCapa[k] + anchos[k] < d + 1);
      const finales = [o, ...ks.map((k) => xCapa[k] + anchos[k])];
      const inicios = [...ks.map((k) => xCapa[k]), d];
      const medios = finales.map((f, j) => (f + inicios[j]) / 2).filter((m) => Number.isFinite(m));
      return [...medios.flatMap((m) => [{ x: m, y: y - 7, ancla: "middle" }, { x: m, y: y + 16, ancla: "middle" }]), { x: xmedio, y: y + 16, ancla: "middle" }, { x: xmedio, y: y - 7, ancla: "middle" }];
    };
    for (const c of cables) {
      const texto = datos.lineas[c.linea].etiqueta;
      if (!(c.inclinado || c.revisar) || !texto) continue;
      const [x1, yo, , , , , x2, yt] = c.p;
      const xm = (x1 + x2) / 2;
      const sube = yt < yo;
      const candidatos: Etiqueta[] = c.revisar ? huecosLibres(c, xm, yo) : [
        { x: xm, y: sube ? yt - 6 : yt + 14, ancla: "middle" },
        { x: xm, y: sube ? yo + 14 : yo - 6, ancla: "middle" },
      ];
      const valida = (r: Rect) =>
        r.x >= 0 && r.y >= 0 && r.y + r.h <= fondoCajas + PAD &&
        !puntos.some(([px, py]) => px > r.x && px < r.x + r.w && py > r.y && py < r.y + r.h) &&
        !otras.some((b) => choca(r, b)) && !puestas.some((b) => choca(r, b));
      // Último recurso de un cable recto que salta capas: bajo la franja de cajas, donde ninguna caja puede tocar la etiqueta.
      const libre: Etiqueta = { x: xm, y: fondoCajas + 16, ancla: "middle" };
      c.etiqueta = candidatos.find((e) => valida(rectDe(e, texto))) ?? (c.revisar ? libre : candidatos[0]);
      if (c.revisar) abajo = Math.max(abajo, c.etiqueta.y + 4);
      puestas.push(rectDe(c.etiqueta, texto));
    }
    for (const c of cables) if (c.etiqueta && datos.lineas[c.linea].etiqueta) arriba = Math.min(arriba, c.etiqueta.y - 14);
    return { caja, cables, derecha, abajo, arriba };
  };
  let trazado = disponer(0);
  if (trazado.arriba < PAD) trazado = disponer(PAD - trazado.arriba);
  const { caja, cables, derecha, abajo } = trazado;
  const ancho = Math.ceil(Math.max(finCajas, derecha) + PAD);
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
