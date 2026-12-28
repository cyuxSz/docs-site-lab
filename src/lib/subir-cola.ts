// Subida de archivos en fila desde el editor: uno a la vez, espera cuando el servidor lo pide y guarda los que fallaron para
// reintentar solo esos. Sin DOM ni red: enviar y esperar van inyectados. Lo cubre tests/ola6-subidas.test.mjs.
import { alAbortar } from "./hardware-editor.ts";
import { segundosDeEspera } from "./importar-cola.ts";

export const MAX_ESPERAS = 5; // esperas seguidas antes de dar un archivo por fallido

export class ErrorSubida extends Error {
  readonly status: number;
  readonly retryAfter: string | null;
  constructor(status: number, retryAfter: string | null = null) {
    super(`HTTP ${status}`);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

// Rechaza si se corta: quien esperaba no debe seguir.
export const esperarSegundos = (segundos: number, corte: AbortSignal): Promise<void> =>
  new Promise((listo, cortar) => {
    const reloj = setTimeout(listo, segundos * 1000);
    alAbortar(corte, () => {
      clearTimeout(reloj);
      cortar(new TypeError("abortado"));
    });
  });

export interface Envio {
  // Se cortó sin respuesta y no se sabe si llegó. Como el identificador no cambia, un 409 después quiere decir que sí.
  dudosa: boolean;
}

// Envía hasta tener una respuesta definitiva. Con un 429 espera lo que diga el servidor y repite. Lanza el error que lo impidió.
export async function enviarConEspera(envio: Envio, enviar: () => Promise<void>, esperar: (segundos: number) => Promise<void>): Promise<void> {
  for (let esperas = 0; ; esperas++) {
    try {
      return await enviar();
    } catch (e) {
      const status = e instanceof ErrorSubida ? e.status : 0;
      if (status === 409 && envio.dudosa) return;
      if (status === 0 || status >= 500) envio.dudosa = true;
      if (status !== 429 || esperas >= MAX_ESPERAS) throw e;
      await esperar(segundosDeEspera((e as ErrorSubida).retryAfter));
    }
  }
}

export interface Turno<A> extends Envio {
  archivo: A;
  id: string;
  subido: boolean; // ya está en el servidor: reintentar solo pone el enlace
  motivo: string; // vacío si no ha fallado
  reintentable: boolean;
}
export type ResultadoTurno = { ok: true; ajustada?: boolean } | { ok: false; motivo: string; reintentable: boolean };

export function crearFila<A>({ uuid, subir }: { uuid: () => string; subir: (t: Turno<A>, n: number, de: number) => Promise<ResultadoTurno> }) {
  let fallidos: Turno<A>[] = [];
  let ultima: Promise<unknown> = Promise.resolve();

  // Pasa una tanda en orden, después de las anteriores. `sigue` corta lo que quede (el editor se cerró); `alTerminarUno` se
  // llama una vez por archivo, también por los que se cortan.
  function pasar(turnos: Turno<A>[], sigue: () => boolean, alTerminarUno: () => void) {
    const tanda = ultima.then(async () => {
      let hechos = 0;
      let ajustadas = 0;
      const nuevos: Turno<A>[] = [];
      for (const [i, t] of turnos.entries()) {
        try {
          if (!sigue()) continue;
          const r = await subir(t, i + 1, turnos.length);
          if (!sigue()) continue;
          t.motivo = r.ok ? "" : r.motivo;
          t.reintentable = !r.ok && r.reintentable;
          if (!r.ok) nuevos.push(t);
          else {
            hechos++;
            if (r.ajustada) ajustadas++;
          }
        } finally {
          alTerminarUno();
        }
      }
      if (sigue()) fallidos.push(...nuevos);
      return { hechos, ajustadas, fallidos: nuevos };
    });
    ultima = tanda.catch(() => {});
    return tanda;
  }

  return {
    fallidos: (): readonly Turno<A>[] => fallidos,
    agregar: (archivos: A[], sigue: () => boolean = () => true, alTerminarUno: () => void = () => {}) =>
      pasar(archivos.map((archivo) => ({ archivo, id: uuid(), subido: false, dudosa: false, motivo: "", reintentable: false })), sigue, alTerminarUno),
    repetir: pasar,
    // Saca de la lista los que se pueden reintentar, para pasarlos a `repetir`.
    tomarReintentables(): Turno<A>[] {
      const lista = fallidos.filter((t) => t.reintentable);
      fallidos = fallidos.filter((t) => !t.reintentable);
      return lista;
    },
    olvidar(): void {
      fallidos = [];
    },
  };
}
