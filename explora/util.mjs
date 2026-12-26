import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { abrirChrome } from "../tests/navegador/chrome.mjs";
import { levantar } from "./sitio.mjs";
export const espera = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync("capturas", { recursive: true });
const AXE = readFileSync("node_modules/axe-core/axe.min.js", "utf8");
let n = 0;
export async function montar() {
  const sitio = await levantar();
  const chrome = await abrirChrome();
  return {
    sitio, chrome,
    async abrir(quien, pantalla) {
      const p = await chrome.pagina({ pantalla, cookie: quien ? await sitio.entrar(quien) : undefined, origen: sitio.origen });
      p.quien = `${quien}-${pantalla}`;
      return p;
    },
    async cerrar() { await chrome.cerrar(); await sitio.cerrar(); },
  };
}
export async function foto(p, nombre, entera = false) {
  const { data } = await p.cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: entera });
  const f = `${String(++n).padStart(3, "0")}-${p.quien}-${nombre}.png`.replace(/[^\w.-]+/g, "_");
  writeFileSync(`capturas/${f}`, Buffer.from(data, "base64"));
  return f;
}
export const texto = (p, sel = "main") => p.evaluar((s) => (document.querySelector("dialog[open]") ?? document.querySelector(s) ?? document.body).innerText.replace(/\s*\n\s*/g, " | "), sel);
export async function axe(p) {
  await p.cdp("Runtime.evaluate", { expression: AXE });
  return p.evaluar(async () => (await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] })).violations.map((v) => `${v.impact} ${v.id} x${v.nodes.length}: ${v.nodes.slice(0, 3).map((n) => `${n.target.join(" ")} [${(n.any[0]?.message ?? n.all[0]?.message ?? n.none[0]?.message ?? "").slice(0, 160)}]`).join(" ;; ")}`));
}
export const di = (...a) => console.log(...a);
export async function paso(nombre, fn) {
  const t = Date.now();
  try { const r = await fn(); di(`OK   ${nombre} (${Date.now() - t} ms)${r === undefined ? "" : ` → ${typeof r === "string" ? r : JSON.stringify(r)}`}`); return r; }
  catch (e) { di(`FALLA ${nombre}: ${e.message.slice(0, 900)}`); }
}
// Clic de verdad, con ratón, en lo que se ve; dice si algo lo tapa.
export async function clic(p, sel, txt) {
  const r = await p.hasta((s, t) => {
    const el = [...document.querySelectorAll(s)].find((e) => e.getClientRects().length && getComputedStyle(e).visibility !== "hidden" && (!t || e.textContent.trim().startsWith(t)));
    if (!el) return null;
    el.scrollIntoView({ block: "nearest" });
    const q = el.getBoundingClientRect();
    const x = q.x + q.width / 2, y = q.y + q.height / 2;
    const e = document.elementFromPoint(x, y);
    return { x, y, tapado: e && !el.contains(e) && !e.contains(el) ? `${e.tagName}.${e.className}` : null, w: Math.round(q.width), h: Math.round(q.height) };
  }, sel, txt ?? null);
  if (r.tapado) di(`   ! ${sel} tapado por ${r.tapado}`);
  for (const type of ["mousePressed", "mouseReleased"]) await p.cdp("Input.dispatchMouseEvent", { type, x: r.x, y: r.y, button: "left", clickCount: 1 });
  await p.quieta(120);
  return r;
}
export async function archivos(p, sel, files) {
  const { root } = await p.cdp("DOM.getDocument");
  const { nodeId } = await p.cdp("DOM.querySelector", { nodeId: root.nodeId, selector: sel });
  await p.cdp("DOM.setFileInputFiles", { nodeId, files });
}
