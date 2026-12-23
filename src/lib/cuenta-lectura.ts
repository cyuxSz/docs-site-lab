// Historial de lectura separado por cuenta: varias personas pueden usar el mismo perfil del navegador.
// Cada pestaña se queda con la cuenta con la que cargó, así que una antigua nunca escribe en el historial de otra persona.
// El historial de antes de separarlo no dice de quién es (pudo haber varias cuentas): no se asigna a nadie ni se borra.
import type { Almacen } from "./rutas.ts";

// Lo despacha alCargarUsuario (src/lib/pwa.ts) cuando ya se sabe de quién es la sesión.
export const EVENTO_USUARIO_COMPROBADO = "vtdocs-usuario-comprobado";

export const claveDeCuenta = (cuenta: string, clave: string): string => `cuenta:${cuenta.toLowerCase()}:${clave}`;

/** El mismo almacén, pero solo con lo de `cuenta`. */
export const almacenDeCuenta = (alm: Almacen, cuenta: string): Almacen => ({
  get: (k) => alm.get(claveDeCuenta(cuenta, k)),
  set: (k, v) => alm.set(claveDeCuenta(cuenta, k), v),
  remove: (k) => alm.remove(claveDeCuenta(cuenta, k)),
});

/** Anota en la página de quién es. La primera vale: la pestaña no cambia de cuenta sin recargar. */
export function fijarCuenta(doc: any, cuenta: string | null): void {
  try {
    const datos = doc.documentElement.dataset;
    if (cuenta && !datos.cuentaLectura) datos.cuentaLectura = cuenta;
  } catch {}
}

/** Llama a `usar` una vez con el almacén de la cuenta, en cuanto se sepa cuál es. Sin cuenta no se lee ni se guarda nada. */
export function conCuenta(doc: Document, alm: Almacen, usar: (propio: Almacen) => void): void {
  const intentar = () => {
    const cuenta = doc.documentElement.dataset.cuentaLectura;
    if (cuenta) usar(almacenDeCuenta(alm, cuenta));
    return Boolean(cuenta);
  };
  if (!intentar()) doc.addEventListener(EVENTO_USUARIO_COMPROBADO, intentar, { once: true });
}
