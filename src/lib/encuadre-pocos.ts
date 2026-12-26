// Vista inicial del grafo con pocos nodos: que quepan con sus etiquetas (van a la derecha del nodo) y no se encimen.
// Lógica pura, en píxeles de pantalla; RoboticsGraph aplica las posiciones y la caja a Sigma.
export const POCOS_NODOS = 12;
export const LETRA_POCOS = 14; // px

const MARGEN = 28; // px libres en cada borde
const ABAJO = 32; // px extra abajo: ahí van los botones de zoom
const ANCHO_LETRA = 0.6; // ancho medio de una letra respecto a su alto
const ALTO_FILA = 24; // px entre etiquetas que comparten ancho
const JUSTO = { arriba: 4, abajo: 14 }; // márgenes de un lienzo bajo, donde los renglones no caben con los normales
const SEPARACION_MAX = 260; // px: dos nodos sueltos no quedan en los extremos del lienzo

export interface NodoEncuadre { id: string; x: number; y: number; size: number; label: string }
/** `padding` es el stagePadding de Sigma; `letra`, el tamaño de las etiquetas en px. */
export interface Lienzo { ancho: number; alto: number; padding: number; letra: number }
export interface Caja { x: [number, number]; y: [number, number] }
export interface VistaPocos { posiciones: Map<string, [number, number]>; caja: Caja; escala: number }

const anchoEtiqueta = (n: NodoEncuadre, lienzo: Lienzo) => Math.min(n.label.length * lienzo.letra * ANCHO_LETRA + 8, (lienzo.ancho - 2 * MARGEN) * 0.8);

// Bordes del dibujo en píxeles a una escala dada (px por unidad del grafo).
function bordes(nodos: NodoEncuadre[], escala: number, lienzo: Lienzo) {
  return {
    izq: Math.min(...nodos.map((n) => n.x * escala - n.size)),
    der: Math.max(...nodos.map((n) => n.x * escala + n.size + anchoEtiqueta(n, lienzo))),
    aba: Math.min(...nodos.map((n) => n.y * escala - n.size)),
    arr: Math.max(...nodos.map((n) => n.y * escala + n.size)),
  };
}

// La mayor escala a la que todo cabe. Lo que ocupa el dibujo solo crece con la escala: basta una búsqueda binaria.
function escalaQueCabe(nodos: NodoEncuadre[], lienzo: Lienzo): number {
  const distancias = nodos.flatMap((a, i) => nodos.slice(i + 1).map((b) => Math.hypot(a.x - b.x, a.y - b.y))).filter((d) => d > 0);
  if (!distancias.length) return 1;
  let min = 0;
  let max = SEPARACION_MAX / Math.min(...distancias);
  for (let i = 0; i < 40; i++) {
    const escala = (min + max) / 2;
    const b = bordes(nodos, escala, lienzo);
    if (b.der - b.izq <= lienzo.ancho - 2 * MARGEN && b.arr - b.aba <= lienzo.alto - 2 * MARGEN - ABAJO) min = escala;
    else max = escala;
  }
  return min || max;
}

// px entre renglones: menos encima las etiquetas o los nodos.
const separacionMinima = (lienzo: Lienzo, radio: number) => Math.max(20, lienzo.letra + 6, 2 * radio + 0.5);

const seEnciman = (nodos: NodoEncuadre[], escala: number, lienzo: Lienzo) =>
  nodos.some((a) => nodos.some((b) => a !== b && Math.abs(a.y - b.y) * escala < ALTO_FILA
    && b.x >= a.x && (b.x - a.x) * escala < a.size + anchoEtiqueta(a, lienzo) + b.size));

// Un nodo por renglón, de arriba abajo, en el orden del dibujo original. El ancho que dejan libre las etiquetas se usa para
// conservar qué queda a la izquierda y qué a la derecha, sin apretar los renglones.
function enRenglones(nodos: NodoEncuadre[], lienzo: Lienzo): NodoEncuadre[] {
  const xs = nodos.map((n) => n.x);
  const x0 = Math.min(...xs);
  const radio = Math.max(...nodos.map((n) => n.size));
  const renglon = (lienzo.alto - 2 * MARGEN - ABAJO - 2 * radio) / (nodos.length - 1);
  const libre = lienzo.ancho - 2 * MARGEN - 2 * radio - Math.max(...nodos.map((n) => anchoEtiqueta(n, lienzo)));
  const vuelo = Math.min(nodos.length - 1, Math.max(0, libre / renglon)) / (Math.max(...xs) - x0 || 1);
  return [...nodos].sort((a, b) => b.y - a.y || a.x - b.x || a.id.localeCompare(b.id)).map((n, i) => ({ ...n, x: (n.x - x0) * vuelo, y: -i }));
}

// Lienzo tan bajo que los renglones quedarían apretados: varias columnas si caben sus etiquetas; si no, una con los márgenes
// justos. En el peor caso se respeta la separación mínima y lo de abajo se ve al arrastrar. null si hay sitio de sobra.
function enLienzoBajo(nodos: NodoEncuadre[], lienzo: Lienzo): { vista: NodoEncuadre[]; escala: number; abajo: number } | null {
  const radio = Math.max(...nodos.map((n) => n.size));
  const libre = lienzo.alto - 2 * MARGEN - ABAJO - 2 * radio;
  const libreJusto = lienzo.alto - JUSTO.arriba - JUSTO.abajo - ABAJO - 2 * radio;
  const minima = separacionMinima(lienzo, radio);
  const comoda = Math.max(ALTO_FILA, minima);
  if (libre / (nodos.length - 1) >= comoda) return null;
  const porX = [...nodos].sort((a, b) => a.x - b.x || b.y - a.y || a.id.localeCompare(b.id));
  const repartir = (columnas: number, escala: number) => {
    const filas = Math.ceil(nodos.length / columnas);
    const vista: NodoEncuadre[] = [];
    let izq = 0;
    for (let c = 0; c < columnas; c++) {
      const columna = porX.slice(c * filas, (c + 1) * filas).sort((a, b) => b.y - a.y || a.x - b.x || a.id.localeCompare(b.id));
      vista.push(...columna.map((n, i) => ({ ...n, x: (izq + radio) / escala, y: -i })));
      izq += 2 * radio + Math.max(0, ...columna.map((n) => anchoEtiqueta(n, lienzo))) + 12;
    }
    return { vista, ancho: izq - 12 };
  };
  for (const [alto, separacion] of [[libre, comoda], [libreJusto, minima]]) {
    for (let columnas = 1; columnas <= nodos.length / 2; columnas++) {
      const escala = Math.min(alto / (Math.ceil(nodos.length / columnas) - 1), 2 * comoda);
      if (escala < separacion) continue;
      const { vista, ancho } = repartir(columnas, escala);
      if (ancho <= lienzo.ancho - 2 * MARGEN || columnas === 1) return { vista, escala, abajo: alto === libre ? ABAJO : ABAJO + JUSTO.abajo - JUSTO.arriba };
    }
  }
  const dibujo = minima * (nodos.length - 1) + 2 * radio;
  return { vista: repartir(1, minima).vista, escala: minima, abajo: lienzo.alto - dibujo - 2 * JUSTO.arriba };
}

/** null si no son pocos nodos. La caja se calcula para que Sigma dibuje justo a esta escala. */
export function encuadrarPocos(nodos: NodoEncuadre[], lienzo: Lienzo): VistaPocos | null {
  const { ancho, alto, padding } = lienzo;
  if (!nodos.length || nodos.length > POCOS_NODOS || ancho <= 0 || alto <= 0) return null;
  let vista = nodos;
  let escala = escalaQueCabe(vista, lienzo);
  let abajo = ABAJO;
  if (seEnciman(vista, escala, lienzo)) {
    const bajo = enLienzoBajo(nodos, lienzo);
    if (bajo) ({ vista, escala, abajo } = bajo);
    else {
      vista = enRenglones(nodos, lienzo);
      escala = escalaQueCabe(vista, lienzo);
    }
  }
  const b = bordes(vista, escala, lienzo);
  const lado = Math.min(ancho, alto);
  const util = Math.max(1, lado - 2 * padding) / lado / escala / 2;
  const [cx, cy] = [(b.izq + b.der) / 2 / escala, (b.aba + b.arr - abajo) / 2 / escala];
  return {
    posiciones: new Map(vista.map((n) => [n.id, [n.x, n.y]])),
    caja: { x: [cx - ancho * util, cx + ancho * util], y: [cy - alto * util, cy + alto * util] },
    escala,
  };
}

/** Parte del lienzo que deja libre el panel de detalle: a un lado en escritorio, debajo en teléfono. Medidas del lienzo. */
export function zonaLibre(ancho: number, alto: number, panel: { left: number; top: number; width: number } | null): { ancho: number; alto: number } {
  if (!panel || panel.width <= 0) return { ancho, alto };
  const hoja = panel.width > ancho * 0.6;
  return hoja ? { ancho, alto: Math.max(0, Math.min(alto, panel.top)) } : { ancho: Math.max(0, Math.min(ancho, panel.left)), alto };
}

/** ¿El punto (px del lienzo) no se ve entero? Entonces hay que centrarlo. */
export const fueraDeVista = (p: { x: number; y: number }, radio: number, ancho: number, alto: number): boolean =>
  !(p.x >= radio && p.x <= ancho - radio && p.y >= radio && p.y <= alto - radio);

/** ¿Hay que rehacer alto y encuadre? Un cambio pequeño (aparece la barra de desplazamiento) no cuenta: haría un ciclo. */
export const cambiaElAncho = (antes: number, ahora: number): boolean => ahora > 0 && Math.abs(ahora - antes) > 20;

/** Alto del lienzo en teléfono: un renglón cómodo por nodo, sin pasar del tope de pantalla. */
export const altoPocos = (n: number, tope: number): number => Math.round(Math.min(tope, Math.max(300, n * 44 + 2 * MARGEN + ABAJO)));
