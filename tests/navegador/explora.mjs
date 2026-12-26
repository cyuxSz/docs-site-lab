import { levantar, ARCHIVOS } from "./sitio.mjs";
import { abrirChrome } from "./chrome.mjs";
const S = process.env.SALIDA || "capturas";
const s = await levantar();
const c = await abrirChrome();
const d = (...a) => console.log(...a);
async function paso(nombre, fn) { const t = Date.now(); try { d(`\n### ${nombre}`); await fn(); } catch (e) { d(`!!! ${nombre}: ${e.stack?.slice(0, 900)}`); } d(`(${Date.now() - t} ms)`); }
async function tabs(p, max = 90) {
  const vistos = []; let malos = 0;
  for (let i = 0; i < max; i++) {
    await p.tecla("Tab");
    const f = await p.foco();
    if (!f) { d(`   fin tras ${i}`); break; }
    const id = f.etiqueta + f.nombre + f.rect;
    if (vistos[0] === id && i > 1) { d(`   vuelta tras ${i}`); break; }
    vistos.push(id);
    if (f.fuera || f.tapado || (!f.contorno && !f.sombra)) { malos++; d("   MAL", JSON.stringify(f)); }
  }
  d(`   tabs ${vistos.length}, malos ${malos}`);
}
const RUTAS = ["/", "/uuv/", "/uuv/software/", "/uuv/control/", "/uuv/electronica/", "/uuv/electronica/?p=placa", "/uuv/mecanica/?p=montaje", "/uuv/grafo/", "/uuv/novedades/", "/uuv/auditoria/", "/leer-sin-conexion/", "/admin/proyectos/", "/admin/"];
for (const pantalla of ["escritorio", "telefono"]) {
  for (const ruta of RUTAS) await paso(`${pantalla} ${ruta}`, async () => {
    const p = await c.pagina({ pantalla, cookie: s.cookie, origen: s.origen });
    try {
      await p.ir(ruta); await p.quieta(900);
      d("   desborde", JSON.stringify(await p.desbordes()));
      await p.captura(`${S}/${pantalla}-${ruta.replace(/\W+/g, "_")}.png`);
      await tabs(p);
      await p.captura(`${S}/${pantalla}-${ruta.replace(/\W+/g, "_")}-fin.png`);
      if (p.errores.length) d("   ERRORES", JSON.stringify([...new Set(p.errores)]));
    } finally { await p.cerrar(); }
  });
}
await c.cerrar(); await s.cerrar();
