// Panel de administración: cerrar todas las sesiones de una persona. El segundo clic confirma; cambiar el usuario lo anula.
import { limpiarLogin, loginValido, mensajeErrorAdmin, opcionesEscrituraAdmin } from "../lib/admin-roles.ts";
import { pedirApi } from "../lib/hardware-editor.ts";

const form = document.querySelector<HTMLFormElement>("[data-admin-sesiones]");
if (form) {
  const campo = form.querySelector<HTMLInputElement>("input")!;
  const boton = form.querySelector<HTMLButtonElement>("button")!;
  const estado = form.querySelector<HTMLElement>("[data-admin-sesiones-estado]")!;
  let confirmado = "";
  const reiniciar = (texto = "") => {
    confirmado = "";
    boton.textContent = "Cerrar sesiones";
    estado.textContent = texto;
  };
  campo.addEventListener("input", () => reiniciar());
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (boton.disabled) return;
    const login = limpiarLogin(campo.value);
    if (!loginValido(login)) return reiniciar("Escribe un usuario de GitHub válido.");
    if (confirmado !== login) {
      confirmado = login;
      boton.textContent = "Sí, cerrarlas";
      estado.textContent = `Se cerrarán todas las sesiones de @${login}. Pulsa otra vez para confirmar.`;
      return;
    }
    boton.disabled = true;
    estado.textContent = "Cerrando…";
    const r = await pedirApi((u, i) => fetch(u, i), "/api/admin/roles/", opcionesEscrituraAdmin("POST", { accion: "cerrar-sesiones", login }));
    boton.disabled = false;
    reiniciar(r.status === 200 ? `Sesiones de @${login} cerradas.` : mensajeErrorAdmin(r.status || r.fallo || 500));
  });
}
