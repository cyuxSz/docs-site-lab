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
        l[n].dataset.prueba = "x"; l[n].focus(); if (document.activeElement !== l[n]) return "NOENFOCA";
        return (l[n].getAttribute("aria-label") || l[n].textContent).trim().slice(0, 50) + " <" + l[n].tagName + (l[n].id ? "#" + l[n].id : "") + ">";
      }, i);
      if (hay === null) break;
      if (hay === "NOENFOCA") continue;
      if (/salir$|cerrar sesión/i.test(hay)) continue;
      p.errores.length = 0;
      if (!/<SELECT/.test(hay)) await p.tecla("Enter"); else continue;
      await p.quieta(350);
      const f = await p.foco(); const mismo = await p.evaluar(() => document.activeElement?.dataset?.prueba === "x");
      const dlg = await p.evaluar(() => !!document.querySelector("dialog[open]"));
      const des = await p.desbordes();
      const previa = (!f || f.tapado || f.fuera || des.malos.length) ? (await p.cdp("Page.captureScreenshot", { format: "jpeg", quality: 45 })).data : null;
      await p.tecla("Escape"); await p.quieta(200);
      const g = await p.foco(); const vuelve = await p.evaluar(() => document.activeElement?.dataset?.prueba === "x");
      if (previa) FOTOS.push([`${pantalla}-${ruta.replace(/\W+/g, "_")}-${i}`, previa]);
      const raro = !f || !g || f.fuera || f.tapado || g.fuera || g.tapado || (!f.contorno && !f.sombra) || (dlg && !vuelve) || des.malos.length || des.ancho > 0 || p.errores.length;
      if (raro) d(`  ${pantalla} ${ruta} ${raro ? "RARO" : "ok"} [${hay}] dlg=${dlg} → ${mismo ? "= " : ""}${corto(f)} | Esc → ${vuelve ? "= " + (g.fuera || g.tapado ? corto(g) : "") : corto(g)}${des.malos.length || des.ancho > 0 ? " DESBORDE " + JSON.stringify(des) : ""}${p.errores.length ? " ERR " + JSON.stringify(p.errores) : ""}`);
    }
  } finally { await p.cerrar(); }
}
await Promise.all(["escritorio", "telefono"].map(async (pantalla) => {
  for (const ruta of ["/uuv/control/", "/uuv/electronica/?p=placa", "/uuv/electronica/", "/uuv/grafo/", "/uuv/"]) await paso(`${pantalla} botones ${ruta}`, () => botones(pantalla, ruta));
}));

// ---- flujos ----
for (const pantalla of ["escritorio", "telefono"]) await paso(`${pantalla} buscar con red`, async () => {
  const p = await nueva(pantalla);
  await p.ir("/uuv/"); await p.quieta(500);
  await p.tecla("/"); await p.quieta(800);
  d("  foco al abrir", corto(await p.foco()));
  await p.escribir("/pose"); await p.quieta(1500);
  d("  codigos", JSON.stringify(await p.evaluar(() => [...document.querySelectorAll("[data-busqueda-codigos-lista] li")].map((l) => [l.innerText, l.querySelector("a").getAttribute("href")]))));
  d("  hw", JSON.stringify(await p.evaluar(() => [document.querySelector("[data-busqueda-hw-estado]").textContent, ...[...document.querySelectorAll("[data-busqueda-hw-lista] li")].map((l) => l.innerText)])));
  d("  desborde", JSON.stringify(await p.desbordes()));
  await foto(p, `buscar-${pantalla}`);
  for (let i = 0; i < 14; i++) { await p.tecla("Tab"); const f = await p.foco(); d("  tab", corto(f)); if (/Placa/.test(f?.nombre)) break; }
  const n = p.cargas; await p.tecla("Enter"); await p.cargada(n).catch((e) => d(e.message)); await p.quieta(1200);
  d("  destino", JSON.stringify(await p.evaluar(() => { const h = document.getElementById(location.hash.slice(1)); return [location.href, h?.textContent, h && Math.round(h.getBoundingClientRect().top), Math.round(document.querySelector("header")?.getBoundingClientRect().bottom)]; })));
  d("  cabecera tapa?", await p.evaluar(() => { const h = document.getElementById(location.hash.slice(1)); const r = h.getBoundingClientRect(); const e = document.elementFromPoint(r.x + 20, r.y + r.height / 2); return e?.outerHTML.slice(0, 80); }));
  d("  foco tras saltar", corto(await p.foco()));
  await p.tecla("Tab"); d("  siguiente tab", corto(await p.foco()));
  await foto(p, `destino-${pantalla}`);
  // de Software a una sección de la misma página abierta
  await p.tecla("k", "ctrl"); await p.quieta(800); await p.escribir("INA219"); await p.quieta(1500);
  for (let i = 0; i < 14; i++) { await p.tecla("Tab"); const f = await p.foco(); if (/Placa/.test(f?.nombre)) break; }
  await p.tecla("Enter"); await p.quieta(600);
  d("  misma página", JSON.stringify(await p.evaluar(() => { const h = document.getElementById(location.hash.slice(1)); return [location.href, document.querySelector("dialog[open]")?.id, h && Math.round(h.getBoundingClientRect().top)]; })), corto(await p.foco()));
  await p.tecla("Tab"); d("  siguiente tab", corto(await p.foco()));
  if (p.errores.length) d("  ERRORES", JSON.stringify(p.errores));
  await p.cerrar();
});
for (const pantalla of ["escritorio", "telefono"]) await paso(`${pantalla} mencionada`, async () => {
  const p = await nueva(pantalla);
  await p.ir("/uuv/electronica/?p=placa"); await p.quieta(1200);
  d("  lista", JSON.stringify(await p.evaluar(() => { const s = document.querySelector("[data-hw-mencionada]"); s.scrollIntoView({ block: "center" }); return [s.hidden, ...[...s.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")])]; })));
  await p.quieta(300); await foto(p, `mencionada-${pantalla}`);
  await p.evaluar(() => document.querySelector("[data-hw-mencionada] a[href='/uuv/control/']").focus());
  d("  foco", corto(await p.foco()));
  let n = p.cargas; await p.tecla("Enter"); await p.cargada(n); d("  ->", await p.evaluar(() => location.pathname + " " + document.title));
  await p.evaluar(() => document.querySelector("a[href*='p=placa']").focus());
  n = p.cargas; await p.tecla("Enter"); await p.cargada(n); await p.quieta(1200); d("  ->", JSON.stringify(await p.evaluar(() => [location.href, Math.round(document.getElementById(location.hash.slice(1))?.getBoundingClientRect().top)])));
  if (p.errores.length) d("  ERRORES", JSON.stringify(p.errores));
  await p.cerrar();
});
for (const pantalla of ["escritorio", "telefono"]) await paso(`${pantalla} sin usar`, async () => {
  const p = await nueva(pantalla);
  await p.ir("/uuv/electronica/"); await p.quieta(900);
  await p.evaluar(() => { const v = (s) => [...document.querySelectorAll(s)].find((b) => b.offsetParent && b.getAttribute("aria-expanded") === "false"); v("[data-barra=izq]")?.click(); }); await p.quieta(500);
  await p.evaluar(() => document.querySelector("[data-hw-abrir-sin-usar]").focus()); d("  boton", corto(await p.foco()));
  await p.tecla("Enter"); await p.quieta(900);
  const ver = () => p.evaluar(() => { const g = document.querySelector("#hw-sin-usar"); return g.innerText.replace(/\n+/g, " | "); });
  d("  dlg", await ver(), "|| foco", corto(await p.foco())); await foto(p, `sinusar-${pantalla}`); d("  desborde", JSON.stringify(await p.desbordes()));
  await p.evaluar(() => { const b = [...document.querySelectorAll("#hw-sin-usar button")].find((b) => /version-vieja/.test(b.getAttribute("aria-label"))); b?.focus(); });
  for (let i = 0; i < 2; i++) { await p.tecla("Enter"); await p.quieta(700); d("  tras Enter", i, await ver(), "|| foco", corto(await p.foco())); await foto(p, `sinusar-${pantalla}-${i}`); d("  desborde", JSON.stringify(await p.desbordes())); }
  if (pantalla === "telefono") { await p.evaluar(() => { [...document.querySelectorAll("#hw-sin-usar button")].find((b) => /nadie/.test(b.getAttribute("aria-label")))?.focus(); }); for (let i = 0; i < 2; i++) { await p.tecla("Enter"); await p.quieta(700); d("  libre", i, await ver(), "|| foco", corto(await p.foco())); } }
  await p.tecla("Escape"); d("  al cerrar", corto(await p.foco()));
  if (p.errores.length) d("  ERRORES", JSON.stringify(p.errores));
  await p.cerrar();
});
await c.cerrar(); await s.cerrar();
for (const [n, b] of FOTOS.slice(0, 40)) d(`@@FOTO ${n} ${b}`);
