// Decide si el editor abre la base de borradores (IndexedDB) tras la comprobación de usuario de Base.astro. Solo abre
// con "comprobado" (el marcador es el usuario de la sesión) o "sin-almacen" (localStorage inaccesible: no hay marcador
// que comprobar). Con "no-comprobado" (marcador vacío o de otro usuario: la comprobación falló al purgar, falló o tardó
// más del tope) abrir sería peligroso: la purga pendiente cerraría el almacén con los borradores nuevos dentro, o se
// abriría la base sin purgar del usuario anterior. En ese caso espera el aviso de la comprobación
// (EVENTO_USUARIO_COMPROBADO) y lo reintenta una sola vez. Nunca abre si la señal de la página se abortó.
import { EVENTO_USUARIO_COMPROBADO, type EstadoUsuario } from "./pwa.ts";

type Senal = { aborted: boolean; addEventListener?: (tipo: string, fn: () => void, opciones?: any) => void; removeEventListener?: (tipo: string, fn: () => void) => void };
type Doc = { addEventListener: (tipo: string, fn: () => void) => void; removeEventListener: (tipo: string, fn: () => void) => void };

export type ResultadoApertura<T> = { intentado: boolean; almacen: T | null };

const puedeAbrir = (estado: unknown) => estado === "comprobado" || estado === "sin-almacen";

// `esperar(maxMs)` es esperarUsuarioComprobado ya atado al usuario (maxMs undefined: su tope; 0: solo mirar el
// marcador). `intentado` dice si se llegó a llamar a `abrir`. Si `abrir` o `esperar` lanzan, no se abre.
export async function abrirTrasComprobar<T>({
  esperar,
  abrir,
  senal,
  doc,
}: {
  esperar: (maxMs?: number) => Promise<EstadoUsuario>;
  abrir: () => Promise<T | null>;
  senal?: Senal | null;
  doc?: Doc | null;
}): Promise<ResultadoApertura<T>> {
  const nada: ResultadoApertura<T> = { intentado: false, almacen: null };
  const abortada = () => senal?.aborted === true;
  const intentar = async (estado: EstadoUsuario): Promise<ResultadoApertura<T>> => {
    if (abortada() || !puedeAbrir(estado)) return nada;
    let almacen: T | null = null;
    try {
      almacen = (await abrir()) ?? null;
    } catch {
      almacen = null;
    }
    return { intentado: true, almacen };
  };
  try {
    if (abortada()) return nada;
    const estado = await esperar();
    if (abortada()) return nada;
    if (puedeAbrir(estado)) return await intentar(estado);
    if (!doc || typeof doc.addEventListener !== "function" || typeof doc.removeEventListener !== "function") return nada;
    // Reintento único: al llegar el aviso de la comprobación (o al reemplazarse la página, sin abrir).
    const aviso = await new Promise<boolean>((resolver) => {
      const fin = (llego: boolean) => {
        try {
          doc.removeEventListener(EVENTO_USUARIO_COMPROBADO, alAviso);
          senal?.removeEventListener?.("abort", alAbortar);
        } catch {}
        resolver(llego);
      };
      const alAviso = () => fin(true);
      const alAbortar = () => fin(false);
      try {
        doc.addEventListener(EVENTO_USUARIO_COMPROBADO, alAviso);
        senal?.addEventListener?.("abort", alAbortar);
      } catch {
        fin(false);
      }
    });
    if (!aviso || abortada()) return nada;
    const otra = await esperar(0);
    return await intentar(otra);
  } catch {
    return nada;
  }
}
