// Miembro (buscar, comentar, leer sin red), administradora (altas, bajas, proyecto nuevo) y sesión caducada.
import { axe, clic, di, foto, montar, paso, texto } from "./util.mjs";
const m = await montar();
const { sitio } = m;
for (const pantalla of ["escritorio", "telefono"]) {
  di(`\n######## miembro ${pantalla}`);
  const p = await m.abrir("miembro", pantalla);
  await p.ir("/");
  for (const q of ["INA219", "rodamiento", "placa potencia", "bateria", "plcaa", "0x1F", "xyzzy", "tornillo", "SKF 6204", "uuv_control"]) {
    await paso(`buscar ${q}`, async () => {
      await p.ir("/uuv/");
      if (q === "INA219") { await clic(p, pantalla === "telefono" ? "[data-search-open]" : "[data-search-open]"); await p.quieta(400); await foto(p, "buscador-vacio"); di("   vacío:", (await texto(p)).slice(0, 700)); await p.tecla("Escape"); }
      await p.tecla("/");
      await p.hasta(() => document.activeElement?.matches("input.pagefind-ui__search-input"));
      const t = Date.now();
      await p.escribir(q);
      await p.quieta(1600);
      await foto(p, `busca-${q}`);
      return (await p.evaluar(() => document.querySelector("dialog#search").innerText.replace(/\s*\n\s*/g, " | "))).slice(0, 1100);
    });
  }
  await paso("axe buscador", () => axe(p));
  await paso("miembro: página de hardware", async () => { await p.ir("/uuv/electronica/?p=placa"); await p.quieta(1200); await foto(p, "pagina", true); return (await p.evaluar(() => document.body.innerText.replace(/\s*\n\s*/g, " | "))).slice(0, 2500); });
  await paso("miembro: historial", async () => { if (pantalla === "telefono") { await clic(p, "[data-barra=der]"); await p.quieta(300); } await clic(p, "[data-hw-historial] summary"); await p.quieta(800); return p.evaluar(() => document.querySelector("[data-hw-historial]").innerText); });
  if (pantalla === "telefono") await p.tecla("Escape");
  await paso("miembro: comentar en software", async () => { await p.ir("/uuv/control/"); await p.evaluar(() => document.querySelector("section.comentarios").scrollIntoView()); await clic(p, "[data-comentarios-toggle]"); await p.quieta(800); await clic(p, "[data-comentarios-agregar]"); await p.enfocar("#comentario-texto"); await p.escribir("Ganancia distinta en la alberca, @editora"); await clic(p, "#comentarios-form button[type=submit]"); await p.quieta(1200); await foto(p, "comentado"); return p.evaluar(() => document.querySelector("section.comentarios").innerText); });
  await p.cerrar();
}
di("\n######## editora ve lo que la nombra");
{
  const p = await m.abrir("editora", "escritorio");
  for (const r of ["/", "/uuv/", "/uuv/comentarios/", "/uuv/control/"]) { await p.ir(r); await p.quieta(1200); await foto(p, `aviso-${r}`); di(r, (await p.evaluar(() => document.body.innerText.replace(/\s*\n\s*/g, " | "))).slice(0, 900)); }
  await p.cerrar();
}
for (const pantalla of ["escritorio", "telefono"]) {
  di(`\n######## administradora ${pantalla}`);
  const p = await m.abrir("jefa", pantalla);
  await paso("panel", async () => { await p.ir("/admin/"); await p.hasta(() => !document.querySelector("[data-admin-contenido]").hidden); await p.quieta(800); await foto(p, "admin", true); return (await texto(p)).slice(0, 3000); });
  await paso("buscar usuario", async () => { await p.enfocar("#admin-login"); await p.escribir("octocat"); await clic(p, "[data-admin-buscar-btn]"); await p.quieta(3000); await foto(p, "admin-usuario"); return p.evaluar(() => [document.querySelector("[data-admin-buscar-error]").textContent, document.querySelector("[data-admin-preview-zona]").innerText]); });
  await paso("darle Electrónica", async () => { await p.evaluar(() => { const s = document.querySelector("#admin-disciplina"); s.value = "electronica"; s.dispatchEvent(new Event("change", { bubbles: true })); }); await clic(p, "[data-admin-confirmar]"); await p.quieta(1200); await foto(p, "admin-asignado", true); return p.evaluar(() => [document.querySelector("[data-admin-exito]").textContent, document.querySelector("[data-admin-asignar-error]").textContent, document.querySelector("[data-admin-lista-proyectos]").innerText]); });
  await paso("cerrar sesiones de quien no existe", async () => { await p.enfocar("#admin-sesiones-login"); await p.escribir("nadie-de-nadie"); await clic(p, "[data-admin-sesiones] button"); await p.quieta(900); await foto(p, "admin-sesiones"); return p.evaluar(() => [document.querySelector("[data-admin-sesiones-estado]").textContent, document.querySelector("[data-admin-sesiones]").innerText]); });
  await paso("proyectos", async () => { await p.ir("/admin/proyectos/"); await p.quieta(1500); await foto(p, "proyectos", true); return (await texto(p)).slice(0, 3000); });
  await paso("axe proyectos", () => axe(p));
  if (p.errores.length) di("errores", [...new Set(p.errores)].slice(0, 8));
  await p.cerrar();
}
di("\n######## sesión cerrada a mitad de una edición");
{
  const p = await m.abrir("editora", "escritorio");
  await paso("sesión cerrada", async () => {
    await p.ir("/uuv/electronica/?p=red"); await clic(p, "[data-hw-editar]"); await p.hasta(() => Boolean(document.activeElement?.closest(".ProseMirror")));
    await p.escribir("Trabajo de una hora. ");
    await p.cdp("Network.deleteCookies", { name: (await p.cdp("Network.getAllCookies")).cookies[0].name, url: sitio.origen });
    await clic(p, "[data-hw-guardar]"); await p.quieta(1500); await foto(p, "sin-sesion");
    return p.evaluar(() => [location.href, document.querySelector("[data-hw-editor-error]")?.textContent, document.querySelector("[data-hw-editor-error]")?.innerHTML]);
  });
  await paso("sin sesión: portada y página", async () => { await p.evaluar(() => { window.onbeforeunload = null; }); const r = await p.evaluar(async () => { const x = await fetch("/uuv/", { redirect: "manual" }); return [x.type, x.status]; }); return r; });
  await p.cerrar();
}
di("\n######## sin red");
{
  const p = await m.abrir("miembro", "telefono");
  await paso("descargar", async () => { await p.ir("/leer-sin-conexion/"); await p.hasta(() => navigator.serviceWorker.ready.then(() => Boolean(document.querySelector("[data-lsc-descargar]").offsetParent))); await p.quieta(800); await foto(p, "lsc"); di((await texto(p)).slice(0, 700)); await clic(p, "[data-lsc-fotos]"); await clic(p, "[data-lsc-descargar]"); await p.hasta(() => document.querySelector("[data-lsc-insignia]").textContent === "Lista"); await foto(p, "lsc-lista"); return (await texto(p)).slice(0, 900); });
  await sitio.cortar();
  for (const r of ["/", "/uuv/", "/uuv/control/", "/uuv/electronica/", "/uuv/electronica/?p=placa", "/uuv/grafo/", "/uuv/comentarios/", "/uuv/auditoria/", "/uuv/rutas/editar-paginas/", "/uuv/nada/", "/admin/", "/auth/dispositivos"]) await paso(`sin red ${r}`, async () => { await p.ir(r); await p.quieta(1200); await foto(p, `sinred-${r}`); return [await p.evaluar(() => location.pathname + " · " + document.title), (await texto(p)).slice(0, 420)]; });
  await sitio.volver();
  await p.cerrar();
}
await m.cerrar();
process.exit(0);
