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

const estadoEd = (p) => p.evaluar(() => ({ editando: document.documentElement.hasAttribute("data-hw-editando"), estado: document.querySelector("[data-hw-estado]")?.innerText, error: document.querySelector("[data-hw-editor-error]")?.innerText, sg: document.querySelector("[data-hw-sin-guardar]")?.innerText, avisoB: document.querySelector("[data-hw-borradores-aviso]")?.innerText, cont: document.querySelector("[data-hw-borradores-contador]")?.innerText, oferta: document.querySelector("[data-hw-oferta]")?.hidden ? null : document.querySelector("[data-hw-oferta-texto]")?.innerText, dlg: document.querySelector("dialog[open]")?.id ?? null, version: document.querySelector("[data-hw-version]")?.textContent }));
const D = async (p, t) => d("  " + t, JSON.stringify(await estadoEd(p)), "|| foco", corto(await p.foco()));
for (const pantalla of ["escritorio", "telefono"]) await paso(`${pantalla} editor teclado`, async () => {
  const p = await nueva(pantalla);
  const pag = `t-${pantalla}`;
  await s.api("POST", "/api/hardware/", { proyecto: "uuv", disciplina: "mecanica", pagina: pag, accion: "crear", titulo: `Prueba ${pantalla}` });
  await p.ir(`/uuv/mecanica/?p=${pag}`); await p.quieta(1200);
  await p.evaluar(() => document.querySelector("[data-hw-editar]").focus()); await p.tecla("Enter");
  await p.hasta(() => document.querySelector(".ProseMirror") && !!document.activeElement?.closest(".ProseMirror"));
  await D(p, "abierto");
  await p.escribir("Texto con foco "); await D(p, "escrito");
  await foto(p, `editor-${pantalla}`);
  d("  desborde", JSON.stringify(await p.desbordes()));
  // salir del editor hacia delante y hacia atrás
  await p.tecla("Escape"); await p.tecla("Tab"); d("  Esc Tab", corto(await p.foco()));
  await p.tecla("Tab", "shift"); d("  shift Tab", corto(await p.foco()));
  await p.tecla("Escape"); await p.tecla("Tab", "shift"); d("  Esc shift Tab", corto(await p.foco()));
  // menú Insertar
  await p.evaluar(() => document.querySelector("[data-hw-menu-insertar]").focus()); await p.tecla("Enter"); await p.quieta(200); d("  menu", corto(await p.foco())); await foto(p, `insertar-${pantalla}`); d("  desborde", JSON.stringify(await p.desbordes()));
  for (let i = 0; i < 15; i++) { await p.tecla("ArrowDown"); const f = await p.foco(); if (!f || f.fuera || f.tapado) d("    ↓", corto(f)); }
  await p.tecla("Escape"); d("  Esc menu", corto(await p.foco()));
  await p.tecla("Enter"); await p.quieta(200); for (let i = 0; i < 3; i++) await p.tecla("ArrowDown"); d("  en", corto(await p.foco())); await p.tecla("Enter"); await p.quieta(500); d("  tabla insertada", corto(await p.foco()), await p.evaluar(() => document.querySelectorAll(".ProseMirror table").length)); await foto(p, `tabla-${pantalla}`); d("  desborde", JSON.stringify(await p.desbordes()));
  for (const sel of ["[data-hw-insertar-enlace]", "[data-hw-insertar-diagrama]", "[data-hw-insertar-mermaid]"]) {
    await p.evaluar(() => document.querySelector("[data-hw-menu-insertar]").focus()); await p.tecla("Enter"); await p.quieta(150);
    await p.evaluar((x) => document.querySelector(x).focus(), sel); await p.tecla("Enter"); await p.quieta(1500);
    d("  " + sel, await p.evaluar(() => document.querySelector("dialog[open]")?.id ?? document.querySelector("dialog[open]")?.className ?? null), corto(await p.foco()), JSON.stringify(await p.desbordes())); await foto(p, `${sel.replace(/\W+/g, "")}-${pantalla}`);
    await p.tecla("Escape"); await p.quieta(300); d("     Esc", await p.evaluar(() => document.querySelector("dialog[open]")?.id ?? null), corto(await p.foco()));
    if (await p.evaluar(() => !!document.querySelector("dialog[open]"))) { await p.tecla("Escape"); await p.quieta(300); d("     Esc2", corto(await p.foco())); }
  }
  await p.tecla("s", "ctrl"); await p.quieta(1200); await D(p, "ctrl+s");
  // Vista de lectura y Markdown
  await p.evaluar(() => document.querySelector("[data-hw-vista-hoja]").focus()); await p.tecla("Enter"); await p.quieta(600); await D(p, "hoja"); await p.tecla("Escape"); await p.quieta(200); await D(p, "Esc hoja");
  await p.evaluar(() => document.querySelector("[data-hw-modo-markdown]").focus()); await p.tecla("Enter"); await p.quieta(500); await D(p, "markdown"); await foto(p, `markdown-${pantalla}`); d("  desborde", JSON.stringify(await p.desbordes()));
  await p.escribir(" mas");
  await p.evaluar(() => document.querySelector("[data-hw-tab=previa]")?.focus()); if (pantalla === "telefono") { await p.tecla("Enter"); await p.quieta(400); d("  previa", corto(await p.foco())); }
  await p.evaluar(() => document.querySelector("[data-hw-cancelar]").focus()); await p.tecla("Enter"); await p.quieta(400); await D(p, "cancelar"); await foto(p, `descartar-${pantalla}`);
  await p.tecla("Escape"); await p.quieta(300); await D(p, "seguir");
  await p.evaluar(() => document.querySelector("[data-hw-guardar]").focus()); d("  guardar", corto(await p.foco())); await p.tecla("Enter"); await p.quieta(1500); await D(p, "guardado");
  if (p.errores.length) d("  ERRORES", JSON.stringify(p.errores));
  await p.cerrar();
});
for (const pantalla of ["escritorio", "telefono"]) await paso(`${pantalla} sin conexión`, async () => {
  const p = await nueva(pantalla); try {
  await p.ir("/leer-sin-conexion/"); await p.quieta(800);
  await p.evaluar(() => navigator.serviceWorker.ready.then(() => 1));
  for (let i = 0; i < 8; i++) { const t = await p.evaluar(() => document.querySelector(".lsc").innerText.replace(/\n+/g, " | ") + navigator.serviceWorker.controller); d("  estado", t); if (await p.evaluar(() => !!document.querySelector("[data-lsc-descargar]").offsetParent)) break; await p.quieta(1000); }
  await p.evaluar(() => document.querySelector("[data-lsc-descargar]").focus()); d("  boton", corto(await p.foco()));
  await p.tecla("Enter"); await p.quieta(100); d("  descargando, foco", corto(await p.foco()));
  await p.hasta(() => !!document.querySelector("[data-lsc-borrar]").offsetParent);
  await p.quieta(400); d("  fin", await p.evaluar(() => document.querySelector(".lsc").innerText.replace(/\n+/g, " | ")), "|| foco", corto(await p.foco())); await foto(p, `descarga-${pantalla}`);
  await s.cortar();
  p.errores.length = 0;
  try {
    await p.ir("/uuv/"); await p.quieta(700); d("  /uuv/ sin red", await p.evaluar(() => document.title + " | " + document.querySelector("[data-sin-conexion]")?.textContent));
    for (const q of ["/pose", "0x1F", "INA219", "SKF-6204", "M4x12", "uuv_control", "alberca"]) {
      await p.tecla("k", "ctrl"); await p.quieta(500);
      await p.evaluar(() => { const i = document.querySelector("#search input[type=text], #search input.pagefind-ui__search-input"); i.focus(); i.select(); });
      await p.escribir(q); await p.quieta(1600);
      d("  " + q, JSON.stringify(await p.evaluar(() => ({ cod: [...document.querySelectorAll("[data-busqueda-codigos-lista] a")].map((a) => a.getAttribute("href")), hw: document.querySelector("[data-busqueda-hw-estado]").textContent, pf: document.querySelector(".pagefind-ui__message")?.textContent }))));
      if (q === "/pose") { await foto(p, `buscar-sinred-${pantalla}`); d("  desborde", JSON.stringify(await p.desbordes())); }
      await p.tecla("Escape"); await p.tecla("Escape"); await p.quieta(150);
    }
    await p.tecla("k", "ctrl"); await p.quieta(400); await p.evaluar(() => { const i = document.querySelector("#search input.pagefind-ui__search-input"); i.focus(); i.select(); }); await p.escribir("/pose"); await p.quieta(1600);
    for (let i = 0; i < 14; i++) { await p.tecla("Tab"); const f = await p.foco(); if (/Placa/.test(f?.nombre)) break; }
    const n = p.cargas; await p.tecla("Enter"); await p.cargada(n); await p.quieta(1200);
    d("  destino", JSON.stringify(await p.evaluar(() => { const h = document.getElementById(location.hash.slice(1)); return [location.href, document.title, h && Math.round(h.getBoundingClientRect().top), document.querySelector("[data-hw-estado]")?.textContent, document.querySelector("[data-hw-lectura]")?.innerText.slice(0, 60), document.querySelector("[data-hw-editar]")?.offsetParent !== null, [...document.querySelectorAll("[data-hw-mencionada] a")].map((a) => a.textContent)]; })), corto(await p.foco()));
    await foto(p, `destino-sinred-${pantalla}`);
    for (const r of ["/uuv/control/", "/uuv/grafo/", "/uuv/mecanica/", "/uuv/software/", "/no-guardada/"]) { await p.ir(r).catch((e) => d("   ", e.message)); await p.quieta(500); d("  " + r, await p.evaluar(() => document.title + " | " + document.querySelector("main")?.innerText.slice(0, 90).replace(/\n+/g, " / "))); }
    d("  ERRORES", JSON.stringify([...new Set(p.errores.map((e) => e.replace(/localhost:\d+/g, "S")))]).slice(0, 3000));
  } finally { await s.volver(); }
  } finally { if (p.errores.length) d("  err", JSON.stringify(p.errores).slice(0, 1500)); await foto(p, `fin-sinred-${pantalla}`); await p.cerrar(); }
});
await paso("negativas de borrado", async () => {
  const p = await nueva("telefono");
  await p.ir("/uuv/electronica/"); await p.quieta(900);
  await p.evaluar(() => [...document.querySelectorAll("[data-barra=izq]")].find((b) => b.offsetParent && b.getAttribute("aria-expanded") === "false")?.click()); await p.quieta(400);
  await p.evaluar(() => document.querySelector("[data-hw-abrir-sin-usar]").click()); await p.quieta(900);
  const base = { proyecto: "uuv", disciplina: "mecanica", pagina: "montaje" };
  const a = await s.api("GET", "/api/hardware/?proyecto=uuv&disciplina=mecanica&pagina=montaje");
  await s.api("PUT", "/api/hardware/", { ...base, titulo: a.pagina.titulo, version: a.pagina.version, md: a.pagina.md + `\n[x](/api/archivos/?proyecto=uuv&id=${ARCHIVOS.libre.id})\n` });
  await p.evaluar(() => [...document.querySelectorAll("#hw-sin-usar button")].find((b) => /nadie/.test(b.getAttribute("aria-label")))?.focus());
  await p.tecla("Enter"); await p.tecla("Enter"); await p.quieta(900);
  d("  en uso", await p.evaluar(() => document.querySelector("#hw-sin-usar").innerText.replace(/\n+/g, " | ")), corto(await p.foco())); await foto(p, "negado");
  s.sql("INSERT INTO claves (k, tipo, v) VALUES ('publicacion:pedida', 'string', '9999999999999') ON CONFLICT(k) DO UPDATE SET v = excluded.v");
  await p.tecla("Escape"); await p.evaluar(() => document.querySelector("[data-hw-abrir-sin-usar]").click()); await p.quieta(900);
  d("  sin comprobar", await p.evaluar(() => document.querySelector("#hw-sin-usar").innerText.replace(/\n+/g, " | "))); await foto(p, "sincomprobar");
  await p.cerrar();
});
await c.cerrar(); await s.cerrar();
for (const [n, b] of FOTOS.slice(0, 40)) d(`@@FOTO ${n} ${b}`);
