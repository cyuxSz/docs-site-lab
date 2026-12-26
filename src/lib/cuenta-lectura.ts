// Actividad de cada persona (lectura, rutas, búsquedas, favoritos…) separada por cuenta: varias personas pueden usar el mismo perfil del navegador.
// Cada pestaña se queda con la cuenta con la que cargó, así que una antigua nunca escribe en lo de otra persona.
// Lo guardado antes de separarlo no dice de quién es (pudo haber varias cuentas): no se asigna a nadie ni se borra.
import type { Almacen } from "./rutas.ts";

// Lo despacha alCargarUsuario (src/lib/pwa.ts) cuando ya se sabe de quién es la sesión.
export const EVENTO_USUARIO_COMPROBADO = "vtdocs-usuario-comprobado";

export const claveDeCuenta = (cuenta: string, clave: string): string => `cuenta:${cuenta.toLowerCase()}:${clave}`;

/** El mismo almacén, pero solo con lo de `cuenta`. */
export const almacenDeCuenta = (alm: Almacen, cuenta: string): Almacen => ({
  get: (k) => alm.get(claveDeCuenta(cuenta, k)),
  set: (k, v) => alm.set(claveDeCuenta(cuenta, k), v),
  remove: (k) => alm.remove(claveDeCuenta(cuenta, k)),
  claves: () => {
    const prefijo = claveDeCuenta(cuenta, "");
    return (alm.claves?.() ?? []).filter((k) => k.startsWith(prefijo)).map((k) => k.slice(prefijo.length));
  },
});

/** La clave sin el prefijo de la cuenta de esta página; null si es de otra cuenta, compartida o aún no se sabe cuál es. */
export function claveSinCuenta(doc: Document, clave: string): string | null {
  const cuenta = doc.documentElement.dataset.cuentaLectura;
  const prefijo = cuenta ? claveDeCuenta(cuenta, "") : null;
  return prefijo && clave.startsWith(prefijo) ? clave.slice(prefijo.length) : null;
}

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

/**
 * Almacén de la cuenta para páginas que ya se pueden usar mientras se comprueba la sesión. Hasta saber de quién es (o si no
 * hay cuenta) todo vive en memoria, solo en esta página. `cambiar` hace el cambio ya y, si aún no se sabía la cuenta, lo
 * repite sobre lo suyo en cuanto se sabe: así se suma a lo guardado en vez de pisarlo. `alSaber` avisa para repintar; no se
 * llama si la cuenta ya se conocía al crear el almacén.
 */
export function almacenPersonal(doc: Document, base: Almacen, alSaber: () => void = () => {}): { alm: Almacen; cambiar(hacer: () => void): void } {
  const memoria = new Map<string, string>();
  let actual: Almacen = {
    get: (k) => memoria.get(k) ?? null,
    set: (k, v) => void memoria.set(k, v),
    remove: (k) => void memoria.delete(k),
    claves: () => [...memoria.keys()],
  };
  let pendientes: Array<() => void> | null = [];
  let creado = false;
  conCuenta(doc, base, (propio) => {
    actual = propio;
    const repetir = pendientes ?? [];
    pendientes = null;
    for (const hacer of repetir) hacer();
    if (creado) alSaber();
  });
  creado = true;
  return {
    alm: {
      get: (k) => actual.get(k),
      set: (k, v) => actual.set(k, v),
      remove: (k) => actual.remove(k),
      claves: () => actual.claves?.() ?? [],
    },
    cambiar(hacer) {
      pendientes?.push(hacer);
      hacer();
    },
  };
}
