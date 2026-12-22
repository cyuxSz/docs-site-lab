// Vista inicial del grafo con pocos nodos: que quepan con sus etiquetas (van a la derecha del nodo) y no se encimen.
// Lógica pura, en píxeles de pantalla; RoboticsGraph aplica las posiciones y la caja a Sigma.
export const POCOS_NODOS = 12;
export const LETRA_POCOS = 14; // px

const MARGEN = 28; // px libres en cada borde
const ABAJO = 32; // px extra abajo: ahí van los botones de zoom
const ANCHO_LETRA = 0.6; // ancho medio de una letra respecto a su alto
const ALTO_FILA = 24; // px entre etiquetas que comparten ancho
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

/** null si no son pocos nodos. La caja se calcula para que Sigma dibuje justo a esta escala. */
export function encuadrarPocos(nodos: NodoEncuadre[], lienzo: Lienzo): VistaPocos | null {
  const { ancho, alto, padding } = lienzo;
  if (!nodos.length || nodos.length > POCOS_NODOS || ancho <= 0 || alto <= 0) return null;
  let vista = nodos;
  let escala = escalaQueCabe(vista, lienzo);
  if (seEnciman(vista, escala, lienzo)) {
    vista = enRenglones(nodos, lienzo);
    escala = escalaQueCabe(vista, lienzo);
  }
  const b = bordes(vista, escala, lienzo);
  const lado = Math.min(ancho, alto);
  const util = Math.max(1, lado - 2 * padding) / lado / escala / 2;
  const [cx, cy] = [(b.izq + b.der) / 2 / escala, (b.aba + b.arr - ABAJO) / 2 / escala];
  return {
    posiciones: new Map(vista.map((n) => [n.id, [n.x, n.y]])),
    caja: { x: [cx - ancho * util, cx + ancho * util], y: [cy - alto * util, cy + alto * util] },
    escala,
  };
}

/** Alto del lienzo en teléfono: un renglón cómodo por nodo, sin pasar del tope de pantalla. */
export const altoPocos = (n: number, tope: number): number => Math.round(Math.min(tope, Math.max(300, n * 44 + 2 * MARGEN + ABAJO)));
