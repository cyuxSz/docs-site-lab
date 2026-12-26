import { axe, di, foto, montar, paso, texto } from "./util.mjs";
const m = await montar();
const RUTAS = ["/", "/uuv/", "/uuv/software/", "/uuv/control/", "/uuv/electronica/", "/uuv/electronica/?p=placa", "/uuv/electronica/?p=no-existe", "/uuv/grafo/", "/uuv/rutas/", "/uuv/rutas/editar-paginas/", "/uuv/comentarios/", "/uuv/auditoria/", "/uuv/novedades/", "/uuv/limpieza/", "/uuv/editor-bloques/", "/leer-sin-conexion/", "/guia/instalar-app/", "/guia/agregar-proyecto/", "/acerca/", "/borrado/", "/borrado/?proyecto=uuv", "/auth/dispositivos", "/no-existe/", "/uuv/no-existe/", "/admin/", "/admin/proyectos/", "/sin-conexion/"];
for (const [quien, pantalla] of [["miembro", "escritorio"], ["miembro", "telefono"], ["editora", "escritorio"], ["jefa", "escritorio"], ["jefa", "telefono"]]) {
  const p = await m.abrir(quien, pantalla);
  for (const r of RUTAS) {
    if (quien === "editora" && !/electronica|auditoria|dispositivos|limpieza/.test(r)) continue;
    if (quien === "jefa" && !/admin|auditoria|borrado|electronica\/$|^\/$/.test(r)) continue;
    di(`\n=== ${quien} ${pantalla} ${r}`);
    p.errores.length = 0;
    await paso("abrir", async () => { await p.ir(r); await p.quieta(900); });
    await paso("tiempos", () => p.evaluar(() => { const t = performance.getEntriesByType("navigation")[0]; const rs = performance.getEntriesByType("resource"); return { url: location.pathname + location.search, titulo: document.title, dcl: Math.round(t.domContentLoadedEventEnd), kb: Math.round([t, ...rs].reduce((s, x) => s + (x.transferSize || 0), 0) / 1024), pedidos: rs.length }; }));
    di("   foto", await foto(p, r));
    if (pantalla === "escritorio" || quien === "miembro") di("   texto", (await texto(p)).slice(0, 1600));
    await paso("axe", () => axe(p));
    await paso("desborde", () => p.desbordes());
    if (p.errores.length) di("   errores", p.errores.slice(0, 5));
  }
  await p.cerrar();
}
await m.cerrar();
process.exit(0);
