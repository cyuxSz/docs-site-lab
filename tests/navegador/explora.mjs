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

const API = { proyecto: "uuv", disciplina: "electronica" };
const leer = async (pagina) => (await s.api("GET", `/api/hardware/?proyecto=uuv&disciplina=electronica&pagina=${pagina}`)).pagina;
const abrirEditor = async (p) => { await p.hasta(() => !!document.querySelector("[data-hw-editar]")?.offsetParent); await p.enfocar("[data-hw-editar]"); await p.tecla("Enter"); await p.hasta(() => !!document.activeElement?.closest(".ProseMirror")); };
const textoVisual = (p) => p.evaluar(() => document.querySelector(".ProseMirror")?.innerText.slice(0, 160));
for (const pantalla of ["escritorio", "telefono"]) await paso(`${pantalla} editor sin red, cola, borrador y conflicto`, async () => {
  const p = await nueva(pantalla);
  const pag = `borr-${pantalla}`;
  s.sql("DELETE FROM claves WHERE k LIKE '%:rl:%'");
  await s.api("POST", "/api/hardware/", { ...API, pagina: pag, accion: "crear", titulo: `Borrador ${pantalla}` });
  try {
    await p.ir(`/uuv/electronica/?p=${pag}`); await p.quieta(1200);
    await abrirEditor(p); await D(p, "abierto"); await foto(p, `editor-${pantalla}`);
    await s.cortar();
    await p.escribir("Escrito sin red. "); await p.quieta(600); await D(p, "escrito sin red");
    await p.tecla("s", "ctrl"); await p.quieta(1500); await D(p, "ctrl+s sin red"); d("  texto", await textoVisual(p)); await foto(p, `cola-${pantalla}`); d("  desborde", JSON.stringify(await p.desbordes()));
    await s.volver();
    await p.evaluar(() => window.dispatchEvent(new Event("online"))); await p.quieta(4000); await D(p, "vuelve la red");
    d("  servidor", JSON.stringify(await leer(pag)).slice(0, 260));
    // cancelar para salir: lo que haya
    await p.tecla("s", "ctrl"); await p.quieta(1500); await D(p, "ctrl+s con red"); d("  servidor", JSON.stringify(await leer(pag)).slice(0, 260));
    if (await p.evaluar(() => !!document.querySelector("dialog[open]"))) { await foto(p, `trasvolver-${pantalla}`); }
  } finally { await s.volver().catch(() => {}); }
  // recuperar borrador: escribir y recargar sin guardar
  const p2 = p;
  await p2.ir(`/uuv/electronica/?p=cableado`); await p2.quieta(1000);
  await abrirEditor(p2); await p2.escribir("Se me olvidó guardar. "); await p2.quieta(2500);
  await p2.ir(`/uuv/electronica/?p=placa`); d("  dialogos", JSON.stringify(p2.dialogos)); await p2.quieta(900);
  await p2.ir(`/uuv/electronica/?p=cableado`); await p2.quieta(1200); await D(p2, "de vuelta");
  await abrirEditor(p2); await p2.quieta(900); await D(p2, "oferta"); await foto(p2, `oferta-${pantalla}`); d("  desborde", JSON.stringify(await p2.desbordes()));
  await p2.enfocar("[data-hw-oferta-recuperar]"); d("  boton", corto(await p2.foco())); await p2.tecla("Enter"); await p2.quieta(1200); await D(p2, "recuperado"); d("  texto", await textoVisual(p2));
  // conflicto: otra persona guarda mientras
  const c0 = await leer("cableado");
  await s.api("PUT", "/api/hardware/", { ...API, pagina: "cableado", titulo: c0.titulo, version: c0.version, md: `Cambio de otra persona (${pantalla}).\n\n${c0.md}` });
  await p2.tecla("s", "ctrl"); await p2.quieta(2000); await D(p2, "conflicto"); await foto(p2, `conflicto-${pantalla}`); d("  desborde", JSON.stringify(await p2.desbordes()));
  for (let i = 0; i < 6; i++) { await p2.tecla("Tab"); d("   tab", corto(await p2.foco())); }
  await p2.tecla("Escape"); await p2.quieta(300); await D(p2, "decidir después");
  await p2.tecla("s", "ctrl"); await p2.quieta(2000); await D(p2, "otra vez");
  await p2.enfocar("[data-hw-usar-mia]"); await p2.tecla("Enter"); await p2.quieta(2000); await D(p2, "usar la mía"); d("  servidor", JSON.stringify(await leer("cableado")).slice(0, 200)); await foto(p2, `resuelto-${pantalla}`);
  if (p2.errores.length) d("  ERRORES", JSON.stringify([...new Set(p2.errores)]).slice(0, 1500));
  await p2.cerrar();
});
const grafo = (p) => p.evaluar(() => ({ url: location.search + location.hash, cuenta: document.querySelector(".rg-count")?.textContent, tour: document.querySelector(".rg-tour")?.innerText.replace(/\n+/g, " | ").slice(0, 200), aviso: document.querySelector(".rama-aviso")?.innerText, rama: document.querySelector("input[name^=rg-rama]:checked")?.value, lienzo: [...document.querySelectorAll(".rg-canvas canvas")].map((c) => c.width).slice(0, 2), detalle: document.querySelector(".rg-detail, .rg-detalle, .rg-panel")?.innerText.slice(0, 80), pres: !!document.querySelector(".rg-presenting"), fs: !!document.fullscreenElement }));
const G = async (p, t) => d("  " + t, JSON.stringify(await grafo(p)), "|| foco", corto(await p.foco()));
for (const pantalla of ["escritorio", "telefono"]) await paso(`${pantalla} grafo`, async () => {
  const p = await nueva(pantalla);
  await p.ir("/uuv/grafo/"); await p.quieta(2000); await G(p, "inicio"); await foto(p, `grafo-${pantalla}`); d("  desborde", JSON.stringify(await p.desbordes()));
  const menu = async (id, texto) => { await p.enfocar(`#rg-menubtn-${id}-uuv`); await p.tecla("Enter"); await p.quieta(200); await p.evaluar((t) => [...document.querySelectorAll(".rg-menu-panel:not([hidden]) [role^=menuitem]")].find((b) => b.textContent.startsWith(t)).focus(), texto); await p.tecla("Enter"); await p.quieta(700); };
  await menu("vista", "Mostrar legado"); await G(p, "con legado"); await p.tecla("Escape"); await menu("vista", "Mostrar sin uso"); await G(p, "con sin uso"); await p.tecla("Escape"); await p.quieta(200); d("  foco", corto(await p.foco()));
  const sels = await p.evaluar(() => [...document.querySelectorAll(".rg-field select")].map((x) => [...x.options].map((o) => o.value))); d("  selects", JSON.stringify(sels));
  if (sels.length) { await p.enfocar(".rg-field select"); await p.escribir("Cont"); await p.quieta(900); await G(p, "sección"); await p.evaluar(() => { const x = document.querySelector(".rg-field select"); }); await p.escribir("Todo"); await p.quieta(900); await G(p, "todo"); }
  // buscador de nodos
  await p.enfocar(".rg-toolbar input[type=text], .rg-toolbar input[role=combobox], .rg-toolbar input[type=search]"); await p.escribir("asmc"); await p.quieta(400); d("  buscador", corto(await p.foco())); await p.tecla("Enter"); await p.quieta(900); await G(p, "nodo asmc"); await foto(p, `nodo-${pantalla}`); d("  desborde", JSON.stringify(await p.desbordes())); await p.tecla("Escape"); await p.quieta(300); await G(p, "cerrar nodo");
  // recorrido
  await p.enfocar(".rg-tour-btn"); d("  boton", corto(await p.foco())); const esRec = await p.evaluar(() => { const b = [...document.querySelectorAll(".rg-tour-btn")].find((x) => /Recorrido/.test(x.textContent)); b?.focus(); return b?.textContent; }); d("  rec", esRec);
  await p.tecla("Enter"); await p.quieta(900); await G(p, "paso 1"); await foto(p, `recorrido-${pantalla}`); d("  desborde", JSON.stringify(await p.desbordes()));
  for (let i = 0; i < 2; i++) { await p.enfocar(".rg-tour .rg-primary"); await p.tecla("Enter"); await p.quieta(700); await G(p, "siguiente"); }
  await p.tecla("Escape"); await p.quieta(500); await G(p, "Escape del recorrido");
  if (await p.evaluar(() => !!document.querySelector(".rg-tour"))) { await p.enfocar(".rg-tour-actions button"); await p.tecla("Enter"); await p.quieta(500); await G(p, "cerrar recorrido"); }
  d("  botones", JSON.stringify(await p.evaluar(() => [...document.querySelectorAll(".rg-tour-btn, .rg-toolbar .rg-tool")].map((b) => b.textContent))));
  // rama
  await p.enfocar("input[name^=rg-rama]:checked"); await p.tecla("ArrowDown"); await p.quieta(1500); await G(p, "otra rama"); await foto(p, `rama-${pantalla}`); d("  desborde", JSON.stringify(await p.desbordes()));
  await p.evaluar(() => document.querySelector(".rama-aviso a")?.focus()); d("  enlace aviso", corto(await p.foco())); await p.tecla("Enter"); await p.quieta(1200); await G(p, "volver a la principal");
  // presentación
  await menu("mas", "Modo presentación"); await p.quieta(900); await G(p, "presentación"); await foto(p, `presentacion-${pantalla}`); d("  desborde", JSON.stringify(await p.desbordes()));
  await p.tecla("ArrowDown"); await p.evaluar(() => 1); 
  for (let i = 0; i < 3; i++) { await p.tecla("Tab"); d("   tab", corto(await p.foco())); }
  await p.tecla("Escape"); await p.quieta(900); await G(p, "salir presentación");
  await p.evaluar(() => document.querySelector(".rg-exit")?.focus()); if (await p.evaluar(() => !!document.querySelector(".rg-exit"))) { await p.tecla("Enter"); await p.quieta(700); await G(p, "salir con botón"); }
  // mapa de dependencias
  const formatos = await p.evaluar(() => [...document.querySelectorAll(".u5-map-switch button")].map((b) => b.textContent)); d("  formatos", JSON.stringify(formatos));
  if (formatos.length) { await p.enfocar(".u5-map-switch button:last-child"); await p.tecla("Enter"); await p.quieta(600); await foto(p, `mapa-${pantalla}`); d("  desborde", JSON.stringify(await p.desbordes()), corto(await p.foco())); }
  if (p.errores.length) d("  ERRORES", JSON.stringify([...new Set(p.errores)]).slice(0, 1500));
  await p.cerrar();
});
await paso("menú de proyectos", async () => { const p = await nueva("escritorio"); await p.ir("/uuv/control/"); await p.enfocar(".cabecera-btn-proy"); await p.tecla("Enter"); await foto(p, "menu-proy"); await p.cerrar(); });
await c.cerrar(); await s.cerrar();
for (const [n, b] of FOTOS.slice(0, 40)) d(`@@FOTO ${n} ${b}`);
