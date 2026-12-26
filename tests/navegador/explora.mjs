import { readFileSync } from "node:fs";
import { levantar, ARCHIVOS } from "./sitio.mjs";
import { abrirChrome } from "./chrome.mjs";
const s = await levantar();
const c = await abrirChrome();
const d = (...a) => console.log(...a);
const FOTOS = [];
async function foto(p, nombre) { const { data } = await p.cdp("Page.captureScreenshot", { format: "jpeg", quality: 45, clip: undefined }); FOTOS.push([nombre, data]); }
async function paso(nombre, fn) { const t = Date.now(); try { d(`\n### ${nombre}`); await fn(); } catch (e) { d(`!!! ${nombre}: ${e.stack?.slice(0, 900)}`); } d(`(${Date.now() - t} ms)`); }
const nueva = (pantalla) => c.pagina({ pantalla, cookie: s.cookie, origen: s.origen });
const corto = (f) => (f ? `${f.etiqueta} «${f.nombre}» ${f.rect}${f.fuera ? " FUERA" : ""}${f.tapado ? ` TAPADO(${f.tapado})` : ""}${!f.contorno && !f.sombra ? " SINANILLO" : ""}` : "PERDIDO");
// Cada botón con teclado: Enter y luego Escape.
async function botones(pantalla, ruta, antes) {
  const p = await nueva(pantalla);
  try {
    for (let i = 0; i < 60; i++) {
      await p.ir(ruta); await p.quieta(500); if (antes) await antes(p);
      const hay = await p.evaluar((n) => {
        const l = [...document.querySelectorAll("button, summary, select, [role=button]")].filter((b) => b.getClientRects().length && !b.disabled && b.tabIndex >= 0 && !b.closest("[inert]"));
        if (!l[n]) return null;
        l[n].dataset.prueba = "x"; l[n].focus();
        return (l[n].getAttribute("aria-label") || l[n].textContent).trim().slice(0, 50) + " <" + l[n].tagName + (l[n].id ? "#" + l[n].id : "") + ">";
      }, i);
      if (hay === null) break;
      if (/salir$|cerrar sesión/i.test(hay)) continue;
      p.errores.length = 0;
      if (!/<SELECT/.test(hay)) await p.tecla("Enter"); else continue;
      await p.quieta(350);
      const f = await p.foco(); const mismo = await p.evaluar(() => document.activeElement?.dataset?.prueba === "x");
      const dlg = await p.evaluar(() => !!document.querySelector("dialog[open]"));
      const des = await p.desbordes();
      await p.tecla("Escape"); await p.quieta(200);
      const g = await p.foco(); const vuelve = await p.evaluar(() => document.activeElement?.dataset?.prueba === "x");
      const raro = !f || !g || f.fuera || f.tapado || g.fuera || g.tapado || (!f.contorno && !f.sombra) || (dlg && !vuelve) || des.malos.length || des.ancho > 0 || p.errores.length;
      d(`  ${raro ? "RARO" : "ok"} [${hay}] dlg=${dlg} → ${mismo ? "=" : corto(f)} | Esc → ${vuelve ? "=" : corto(g)}${des.malos.length || des.ancho > 0 ? " DESBORDE " + JSON.stringify(des) : ""}${p.errores.length ? " ERR " + JSON.stringify(p.errores) : ""}`);
      if (raro) await foto(p, `${pantalla}-${ruta.replace(/\W+/g, "_")}-${i}`);
    }
  } finally { await p.cerrar(); }
}
await Promise.all(["escritorio", "telefono"].map(async (pantalla) => {
  for (const ruta of ["/uuv/control/", "/uuv/electronica/?p=placa", "/uuv/electronica/", "/uuv/grafo/", "/uuv/"]) await paso(`${pantalla} botones ${ruta}`, () => botones(pantalla, ruta));
}));
await paso("fotos fijas", async () => {
  for (const [pantalla, ruta] of [["escritorio", "/uuv/electronica/?p=placa"], ["telefono", "/uuv/electronica/?p=placa"], ["telefono", "/uuv/control/"], ["escritorio", "/uuv/grafo/"], ["telefono", "/uuv/grafo/"]]) { const p = await nueva(pantalla); await p.ir(ruta); await p.quieta(1500); await foto(p, `fija-${pantalla}-${ruta.replace(/\W+/g, "_")}`); if (p.errores.length) d(pantalla, ruta, JSON.stringify(p.errores)); await p.cerrar(); }
});
await c.cerrar(); await s.cerrar();
for (const [n, b] of FOTOS.slice(0, 40)) d(`@@FOTO ${n} ${b}`);
