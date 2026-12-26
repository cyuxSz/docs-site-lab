// Añade «Entrar» a un aviso de sesión caducada. Se abre en otra pestaña: la del editor no se toca y basta con volver a guardar.
export function conEnlaceSesion(el: HTMLElement): void {
  if (!/Tu sesión (caducó|venció)/.test(el.textContent ?? "")) return;
  const a = document.createElement("a");
  a.href = `/auth/login?next=${encodeURIComponent(location.pathname + location.search)}`;
  a.target = "_blank";
  a.rel = "noopener";
  a.textContent = "Entrar (se abre en otra pestaña)";
  el.append(" ", a);
}
