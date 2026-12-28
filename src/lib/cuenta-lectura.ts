// Actividad de cada persona (lectura, rutas, búsquedas, favoritos…) separada por cuenta: varias personas pueden usar el mismo perfil del navegador.
// Regla única: solo se lee o se guarda con la cuenta comprobada para esta página. La pestaña no cambia de cuenta sin recargar y,
// si el servidor dice después que la sesión ya no es de esa cuenta, sus almacenes dejan de leer y de guardar (invalidarCuenta).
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
    datos.cuentaComprobada = "1"; // también si no es de nadie
  } catch {}
}

/** Lo despacha invalidarCuenta: quien muestre algo de la cuenta anterior lo retira. */
export const EVENTO_CUENTA_INVALIDADA = "vtdocs-cuenta-invalidada";

/** `login` es de quien es ahora la sesión (null: de nadie). Si la página era de otra cuenta, deja de serlo y devuelve true. */
export function invalidarCuenta(doc: any, login: string | null): boolean {
  const datos = doc.documentElement.dataset;
  if (!datos.cuentaLectura || datos.cuentaLectura.toLowerCase() === login?.toLowerCase()) return false;
  delete datos.cuentaLectura;
  doc.dispatchEvent?.(new (doc.defaultView?.Event ?? Event)(EVENTO_CUENTA_INVALIDADA));
  return true;
}

/** ¿Hay un editor visual abierto o algún campo de texto con algo escrito que no venía en la página? Recargar lo borraría. */
export const hayTextoEscrito = (doc: Document): boolean =>
  doc.querySelector('[contenteditable="true"]') !== null ||
  [...doc.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('textarea, input:not([type="checkbox"], [type="radio"])')].some((c) => c.value !== c.defaultValue);

/**
 * Llama a `usar` una vez con el almacén de la cuenta, en cuanto se sepa cuál es. Sin cuenta no se lee ni se guarda nada, y el
 * almacén entregado queda vacío y sin efecto si la cuenta de la página se invalida.
 */
export function conCuenta(doc: Document, alm: Almacen, usar: (propio: Almacen) => void): void {
  const intentar = () => {
    const cuenta = doc.documentElement.dataset.cuentaLectura;
    if (!cuenta) return false;
    const propio = almacenDeCuenta(alm, cuenta);
    const vigente = () => doc.documentElement.dataset.cuentaLectura === cuenta;
    usar({
      get: (k) => (vigente() ? propio.get(k) : null),
      set: (k, v) => void (vigente() && propio.set(k, v)),
      remove: (k) => void (vigente() && propio.remove(k)),
      claves: () => (vigente() ? propio.claves!() : []),
    });
    return true;
  };
  if (!intentar()) doc.addEventListener(EVENTO_USUARIO_COMPROBADO, intentar, { once: true });
}

/** Se cumple cuando se sabe de quién es la página, o que no es de nadie. Si el aviso no llega, a los `maxMs`. */
export const cuentaComprobada = (doc: Document, maxMs = 5000): Promise<void> =>
  new Promise((listo) => {
    if (doc.documentElement.dataset.cuentaComprobada) return listo();
    doc.addEventListener(EVENTO_USUARIO_COMPROBADO, () => listo(), { once: true });
    setTimeout(listo, maxMs);
  });

// Capa de tutoriales sobre el almacén seguro: si escribir no queda (almacén bloqueado o sin cuota), recuerda
// en memoria lo marcado durante esta visita. No cambia almacenSeguro.
export function almacenConRespaldo(base: Almacen): Almacen {
  const mem = new Map<string, string>();
  return {
    get: (k) => mem.get(k) ?? base.get(k),
    set(k, v) {
      base.set(k, v);
      if (base.get(k) === v) mem.delete(k);
      else mem.set(k, v);
    },
    remove(k) {
      base.remove(k);
      mem.delete(k);
    },
    claves: () => [...new Set([...(base.claves?.() ?? []), ...mem.keys()])],
  };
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
  conCuenta(doc, almacenConRespaldo(base), (propio) => {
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
