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

// Devuelve la respuesta de /auth/me, o null si no la hay. `alRechazar` avisa si es porque el servidor negó la sesión (401 o
// 403) y no por un fallo de conexión o del servidor.
export async function conectarEnlaceAdmin(doc: DocLike, win: WinLike, { pedir, alRechazar }: { pedir: Pedir; alRechazar?: () => void }): Promise<unknown> {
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

  const consultar = async (): Promise<unknown> => {
    const n = ++secuencia;
    ocultar();
    let me: unknown = null;
    try {
      const r = await pedir("/auth/me", { credentials: "same-origin", cache: "no-store" });
      if (r?.status === 401 || r?.status === 403) alRechazar?.();
      me = r && r.ok ? await r.json() : null;
    } catch {
      me = null;
    }
    if (n === secuencia) aplicar(me);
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
