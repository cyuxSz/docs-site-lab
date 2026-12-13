import { PALETA_PCB_CLARA } from "./kicad-pcb-claro.ts";

// Preferencia del fondo del visor KiCanvas (clave propia; "kc:prefs" es de KiCanvas). Tolerante a localStorage roto.
export const CLAVE_FONDO_KICAD = "vt:kicad-fondo";
export type FondoKicad = "claro" | "oscuro";

export function leerFondoKicad(win: any): FondoKicad {
  try {
    return win?.localStorage?.getItem(CLAVE_FONDO_KICAD) === "oscuro" ? "oscuro" : "claro";
  } catch {
    return "claro";
  }
}
export function guardarFondoKicad(win: any, valor: FondoKicad): void {
  try {
    win?.localStorage?.setItem(CLAVE_FONDO_KICAD, valor === "oscuro" ? "oscuro" : "claro");
  } catch {
    /* sin almacenamiento: la preferencia vive solo en la página */
  }
}
export const temaKicad = (f: FondoKicad): string => (f === "oscuro" ? "witchhazel" : "kicad");

const ETIQUETAS_VISOR = new Set(["kc-schematic-viewer", "kc-board-viewer"]);
function buscarVisor(raiz: any, prof: number): any | null {
  if (!raiz || prof > 8 || typeof raiz.querySelectorAll !== "function") return null;
  for (const el of raiz.querySelectorAll("*")) {
    if (ETIQUETAS_VISOR.has(String(el.tagName).toLowerCase())) return el;
  }
  for (const el of raiz.querySelectorAll("*")) {
    if (el.shadowRoot) {
      const v = buscarVisor(el.shadowRoot, prof + 1);
      if (v) return v;
    }
  }
  return null;
}
// Único lugar que conoce los internos del bundle de KiCanvas: el visor interno vive en shadow roots abiertos anidados.
export function visorInternoKicad(embed: any): any | null {
  try {
    return buscarVisor(embed?.shadowRoot, 0);
  } catch {
    return null;
  }
}
export function aplicarTemaVisorKicad(visor: any, tema: string): boolean {
  try {
    if (!visor || !visor.loaded) return false;
    if (typeof visor.update_theme !== "function") return false;
    if (typeof visor.viewer?.paint !== "function" || typeof visor.viewer?.draw !== "function") return false;
    visor.theme = tema;
    visor.update_theme();
    visor.viewer.paint();
    visor.viewer.draw();
    return true;
  } catch {
    return false;
  }
}
// Espera (acotada) a que el visor interno exista y esté cargado. Sin shadowRoot al conectar se abandona sin temporizadores.
export function esperarVisorKicad(embed: any, win: any, ms: number): Promise<any | null> {
  return new Promise((resolver) => {
    if (!embed?.shadowRoot || !win) return resolver(null);
    let fin = false;
    let sondeo: any;
    let plazo: any;
    const terminar = (v: any | null) => {
      if (fin) return;
      fin = true;
      win.clearInterval(sondeo);
      win.clearTimeout(plazo);
      embed.removeEventListener("kicanvas:load", comprobar);
      resolver(v);
    };
    function comprobar() {
      const v = visorInternoKicad(embed);
      if (v && v.loaded) terminar(v);
    }
    embed.addEventListener("kicanvas:load", comprobar);
    comprobar();
    if (fin) return;
    sondeo = win.setInterval(comprobar, 200);
    plazo = win.setTimeout(() => terminar(null), ms);
  });
}

// Constructor de color del bundle (se toma de un color existente del tema de la placa). null si no hay uno utilizable.
function constructorColor(tema: any): any | null {
  try {
    const ctor = tema?.background?.constructor;
    if (typeof ctor !== "function" || ctor === Object) return null;
    const prueba = new ctor(0, 0, 0, 1);
    if (!prueba || typeof prueba.to_css !== "function" || typeof prueba.to_array !== "function") return null;
    return ctor;
  } catch {
    return null;
  }
}
// Construye un tema NUEVO (sin tocar los del bundle) con las claves de la paleta; lanza si algo no se puede crear.
function temaDesdePaleta(ctor: any, paleta: any): any {
  const color = (c: any) => new ctor(c[0] / 255, c[1] / 255, c[2] / 255, c.length > 3 ? c[3] : 1);
  const tema: any = {};
  for (const clave of Object.keys(paleta)) {
    const v = paleta[clave];
    if (Array.isArray(v)) tema[clave] = color(v);
    else {
      const grupo: any = {};
      for (const k of Object.keys(v)) grupo[k] = color(v[k]);
      tema[clave] = grupo;
    }
  }
  return tema;
}
// Fondo del visor de PCB: en claro, paleta propia (PALETA_PCB_CLARA); en oscuro, «witchhazel» del bundle.
// true solo si el fondo pedido quedó pintado y el visor admite la paleta propia; si no, la placa queda con el tema del bundle.
export function aplicarFondoPcbKicad(visor: any, fondo: FondoKicad): boolean {
  try {
    if (!visor || !visor.loaded) return false;
    if (typeof visor.update_theme !== "function") return false;
    if (typeof visor.viewer?.paint !== "function" || typeof visor.viewer?.draw !== "function") return false;
    visor.theme = temaKicad(fondo);
    visor.update_theme();
    const ctor = constructorColor(visor.viewer.theme);
    if (!ctor) {
      visor.viewer.paint();
      visor.viewer.draw();
      return false;
    }
    const gl = visor.viewer.renderer?.gl;
    const temaBundle = visor.viewer.theme;
    const fijarLimpieza = (): void => {
      gl.clearColor(...visor.viewer.theme.background.to_array());
    };
    const sinGl = !gl || typeof gl.clearColor !== "function";
    if (sinGl) {
      visor.viewer.paint();
      visor.viewer.draw();
      return false;
    }
    let propio: any = null;
    if (fondo === "claro") {
      try {
        propio = temaDesdePaleta(ctor, PALETA_PCB_CLARA);
      } catch {
        propio = null;
      }
      if (!propio) {
        visor.viewer.paint();
        visor.viewer.draw();
        return false;
      }
      visor.viewer.theme = propio;
    }
    visor.viewer.paint();
    try {
      fijarLimpieza();
    } catch {
      visor.viewer.theme = temaBundle;
      visor.viewer.paint();
      visor.viewer.draw();
      return false;
    }
    visor.viewer.draw();
    return true;
  } catch {
    return false;
  }
}
