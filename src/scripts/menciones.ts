// Menciones sin leer del menú: una petición por pestaña cada 5 minutos como mucho, para todos los proyectos. Lo leído se guarda
// en este navegador, separado por cuenta. Los textos entran con textContent. Sin sesión o sin red no hay contador ni error.
import { fechaRelativa } from "../lib/comentarios";
import { almacenDeCuenta, conCuenta } from "../lib/cuenta-lectura";
import { almacenSeguro, type Almacen } from "../lib/rutas";
import { CLAVE_CACHE, escribirCache, etiquetaMenciones, leerCache, leerRespuesta, leidas, marcarLeidas, sinLeer, textoContador, TTL_MENCIONES, URL_MENCIONES, type ListaMenciones, type Mencion } from "../lib/menciones-lista";

const raiz = document.querySelector<HTMLDialogElement>("dialog#menciones");
if (raiz) iniciar(raiz);

function iniciar(dlg: HTMLDialogElement) {
  const estado = dlg.querySelector<HTMLElement>("[data-menciones-estado]")!;
  const ul = dlg.querySelector<HTMLElement>("[data-menciones-lista]")!;
  const todas = dlg.querySelector<HTMLButtonElement>("[data-menciones-todas]")!;
  const cerrar = dlg.querySelector<HTMLButtonElement>("[data-menciones-cerrar]")!;
  const abrir = [...document.querySelectorAll<HTMLButtonElement>("[data-menciones-abrir]")];
  const numeros = [...document.querySelectorAll<HTMLElement>("[data-menciones-num]")];
  // En el celular el número va sobre el botón de Ajustes, que es donde está la entrada.
  const ajustes = document.querySelector<HTMLElement>(".cabecera-btn[popovertarget='ajustes']");

  let propio: Almacen | null = null; // lo leído por esta cuenta
  let cache: Almacen | null = null;
  let cuenta = "";
  let lista: ListaMenciones | null = null;
  let fallo = false;
  let pidiendo: Promise<void> | null = null;
  let origen: HTMLElement | null = null; // a quién se devuelve el foco al cerrar
  // Con el almacenamiento bloqueado, lo marcado dura lo que dure la página.
  const enPagina = new Set<string>();
  const pendientes = () => sinLeer(lista, [...(propio ? leidas(propio) : []), ...enPagina]);

  function marcar(ids: string[]) {
    for (const id of ids) enPagina.add(id);
    if (propio) marcarLeidas(propio, ids);
    pintar();
  }

  function fila(m: Mencion, nueva: boolean): HTMLLIElement {
    const li = document.createElement("li");
    li.toggleAttribute("data-nueva", nueva);
    const a = document.createElement("a");
    a.href = m.href;
    a.dataset.id = m.id;
    a.textContent = m.autor ? `${m.autor} te mencionó` : "Te mencionaron";
    if (nueva) {
      const s = document.createElement("span");
      s.className = "sr-only";
      s.textContent = " (sin leer)";
      a.append(s);
    }
    a.addEventListener("click", (e) => {
      marcar([m.id]);
      // Si el comentario está en esta misma página no hay carga que cierre el diálogo.
      if (e.ctrlKey || e.metaKey || e.shiftKey) return;
      origen = null; // el foco se va con el comentario, no vuelve al menú
      dlg.close();
    });
    // El botón central abre otra pestaña y no da «click».
    a.addEventListener("auxclick", (e) => e.button === 1 && marcar([m.id]));
    const extracto = document.createElement("p");
    extracto.textContent = m.extracto;
    const pie = document.createElement("p");
    pie.className = "hw-ayuda";
    pie.textContent = [m.origen, fechaRelativa(m.creado)].filter(Boolean).join(" · ");
    li.append(a, extracto, pie);
    return li;
  }

  function pintar() {
    const nuevas = pendientes();
    for (const n of numeros) {
      n.textContent = nuevas.length ? textoContador(nuevas.length) : "";
      n.hidden = !nuevas.length;
    }
    for (const b of abrir) b.setAttribute("aria-label", etiquetaMenciones(nuevas.length));
    ajustes?.setAttribute("aria-label", nuevas.length ? `Ajustes. ${etiquetaMenciones(nuevas.length)}` : "Ajustes");
    if (!dlg.open) return;
    const ids = new Set(nuevas.map((m) => m.id));
    const enfocada = ul.querySelector<HTMLElement>("a:focus")?.dataset.id;
    ul.replaceChildren(...(lista?.menciones ?? []).map((m) => fila(m, ids.has(m.id))));
    // Las filas son nuevas: el foco vuelve a la misma mención o, si ya no está, al botón de cerrar.
    if (enfocada) ([...ul.querySelectorAll("a")].find((a) => a.dataset.id === enfocada) ?? cerrar).focus();
    todas.hidden = !nuevas.length;
    const texto = fallo
      ? "No se pudieron cargar tus menciones. Revisa tu conexión o vuelve a iniciar sesión."
      : !lista ? "Cargando…"
      : !lista.menciones.length ? "Nadie te ha mencionado todavía."
      : lista.hayMas ? "Se muestran las más recientes." : "";
    if (estado.textContent !== texto) estado.textContent = texto;
  }

  // `ttl`: antigüedad que se acepta de lo ya cargado.
  function cargar(ttl: number): Promise<void> {
    const guardada = leerCache(cache?.get(CLAVE_CACHE) ?? null, Date.now(), ttl);
    if (guardada) {
      lista = guardada;
      fallo = false;
      pintar();
      return Promise.resolve();
    }
    return (pidiendo ??= (async () => {
      try {
        const res = await fetch(URL_MENCIONES, { cache: "no-store", credentials: "same-origin" });
        const nueva = res.ok ? leerRespuesta(await res.json()) : null;
        // La sesión puede haber cambiado en otra pestaña: lo de otra cuenta no se enseña aquí.
        if (!nueva || nueva.yo.toLowerCase() !== cuenta) throw new Error("sin menciones");
        lista = nueva;
        fallo = false;
        cache?.set(CLAVE_CACHE, escribirCache(nueva));
      } catch {
        fallo = true;
      } finally {
        pidiendo = null;
        pintar();
      }
    })());
  }

  for (const b of abrir) {
    b.addEventListener("click", () => {
      // La entrada del celular queda oculta con el panel de Ajustes: se vuelve al botón que lo abre.
      origen = b.closest("#ajustes") ? ajustes : b;
      (document.getElementById("ajustes") as any)?.hidePopover?.();
      if (!dlg.open) dlg.showModal();
      if (!propio) fallo = true; // sin cuenta comprobada no hay a quién preguntar
      pintar();
      if (propio) void cargar(60_000);
    });
  }
  cerrar.addEventListener("click", () => dlg.close());
  // También con Esc. El evento llega después de cerrar: si ya se volvió a abrir, no es de esta vez.
  dlg.addEventListener("close", () => (dlg.open ? undefined : origen?.focus()));
  todas.addEventListener("click", () => {
    marcar(pendientes().map((m) => m.id));
    cerrar.focus(); // el botón pulsado desaparece
  });
  document.querySelector("[data-salir]")?.addEventListener("click", () => cache?.remove(CLAVE_CACHE));
  // Lo marcado en otra pestaña de la misma cuenta.
  addEventListener("storage", pintar);

  conCuenta(document, almacenSeguro(() => localStorage), (alm) => {
    propio = alm;
    cuenta = document.documentElement.dataset.cuentaLectura!.toLowerCase();
    cache = almacenDeCuenta(almacenSeguro(() => sessionStorage), cuenta);
    void cargar(TTL_MENCIONES);
  });
}
