// Enlace «Administración» de la cabecera (Base.astro): solo se ve si /auth/me dice que la sesión es de un admin.
// Es solo un atajo visual: el Worker sigue exigiendo admin en /admin* y /api/admin*. Nada aquí lanza ni escribe HTML.
import { CLAVE_USUARIO } from "./pwa.ts";

type Respuesta = { ok: boolean; status?: number; json(): Promise<unknown> };
type Pedir = (url: string, init: { credentials: "same-origin"; cache: "no-store" }) => Promise<Respuesta>;
type DocLike = { querySelector(sel: string): Element | null; activeElement?: Element | null; location?: { pathname?: string } | null };
type WinLike = { addEventListener(tipo: string, fn: (e: Event) => void): void };

export function esAdminSesion(me: unknown): boolean {
  if (!me || typeof me !== "object") return false;
  const { login, admin } = me as { login?: unknown; admin?: unknown };
  return typeof login === "string" && login.length > 0 && admin === true;
}

function esRutaAdmin(pathname: unknown): boolean {
  return typeof pathname === "string" && (pathname === "/admin" || pathname.startsWith("/admin/"));
}

// Devuelve la respuesta de /auth/me, o null si no la hay; si mientras tanto se volvió a preguntar, la de la última consulta.
// `alResponder` recibe de quién es la sesión cada vez que el servidor lo dice, también después de cargar: el login, o null si
// no hay (401, 403 o sin login). Un fallo de conexión o del servidor no dice nada y no avisa.
export async function conectarEnlaceAdmin(doc: DocLike, win: WinLike, { pedir, alResponder }: { pedir: Pedir; alResponder?: (login: string | null) => void }): Promise<unknown> {
  let enlace: HTMLElement | null = null;
  try {
    enlace = doc.querySelector("[data-admin-enlace]") as HTMLElement | null;
  } catch {
    enlace = null;
  }
  let secuencia = 0;
  let focoMovido = false;

  const ocultar = () => {
    if (!enlace) return;
    try {
      if (doc.activeElement === enlace) {
        const destino = doc.querySelector(".topnav #tema") as HTMLElement | null;
        destino?.focus();
        focoMovido = true;
      }
      enlace.hidden = true;
      enlace.removeAttribute("aria-current");
    } catch {}
  };

  const aplicar = (me: unknown) => {
    if (!enlace) return;
    const devolverFoco = focoMovido;
    focoMovido = false;
    try {
      const visible = esAdminSesion(me);
      enlace.hidden = !visible;
      let ruta: unknown = "";
      try {
        ruta = doc.location?.pathname;
      } catch {}
      if (visible && esRutaAdmin(ruta)) enlace.setAttribute("aria-current", "page");
      else enlace.removeAttribute("aria-current");
      if (visible && devolverFoco) {
        const destino = doc.querySelector(".topnav #tema");
        if (destino && doc.activeElement === destino) enlace.focus();
      }
    } catch {}
  };

  let ultima: Promise<unknown> = Promise.resolve(null);
  const consultar = (): Promise<unknown> => (ultima = preguntar());
  const preguntar = async (): Promise<unknown> => {
    const n = ++secuencia;
    ocultar();
    let me: unknown = null;
    let responde = false;
    try {
      const r = await pedir("/auth/me", { credentials: "same-origin", cache: "no-store" });
      responde = r?.status === 401 || r?.status === 403;
      if (r?.ok) {
        me = await r.json();
        responde = true;
      }
    } catch {
      me = null;
    }
    if (n !== secuencia) return ultima;
    aplicar(me);
    if (responde) {
      const login = (me as { login?: unknown } | null)?.login;
      alResponder?.(typeof login === "string" && login ? login : null);
    }
    return me;
  };

  try {
    win.addEventListener("storage", (e) => {
      const clave = (e as StorageEvent).key;
      if (clave === CLAVE_USUARIO || clave === null) consultar().catch(() => {});
    });
    win.addEventListener("pageshow", (e) => {
      if ((e as PageTransitionEvent).persisted === true) consultar().catch(() => {});
    });
  } catch {}

  return consultar();
}
