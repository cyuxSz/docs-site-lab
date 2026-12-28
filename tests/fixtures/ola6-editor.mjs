// Página de una disciplina en jsdom con el script real del editor. La API la pone cada prueba en `api(url, init)`; las subidas
// (XHR) van a `subida({ id, nombre, archivo })`, que devuelve [estado, cabeceras] o "red". El editor visual no carga: se edita
// en modo Markdown. `antes(w)` prepara la ventana (localStorage, indexedDB) antes de que arranque el script.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { JSDOM, VirtualConsole } from "jsdom";

const leer = (r) => readFileSync(new URL(`../../src/${r}`, import.meta.url), "utf8").replace(/^---[\s\S]*?\n---\r?\n/, "");
const html = leer("pages/[project]/[disciplina].astro")
  .replace("data-hw-proyecto={p.id}", 'data-hw-proyecto="demo"')
  .replace("data-hw-disciplina={disciplina}", 'data-hw-disciplina="electronica"')
  .replace("data-hw-etiqueta={etiqueta}", 'data-hw-etiqueta="Electrónica"')
  .replace("data-hw-usado-por={JSON.stringify(usado)}", 'data-hw-usado-por="{}"')
  .replace(/<HwImportar[^>]*\/>/, () => leer("components/HwImportar.astro"))
  .replace("<HwDescargar />", () => leer("components/HwDescargar.astro"))
  .replace(/<HwEnlazar [^>]*\/>/, () =>
    leer("components/HwEnlazar.astro")
      .replace('{software ? "1" : undefined}', '"1"')
      .replace("{areas}", `'[{"id":"electronica","etiqueta":"Electrónica"},{"id":"mecanica","etiqueta":"Mecánica"}]'`));
let compilacion;
const script = () => (compilacion ??= build({
  entryPoints: [fileURLToPath(new URL("../../src/scripts/hardware-editor.ts", import.meta.url))],
  bundle: true, write: false, format: "iife", platform: "browser",
  plugins: [{ name: "ajenas", setup(b) {
    b.onResolve({ filter: /^(\.\/editor-visual|\.\/diagramas|\.\/mermaid|\.\/comentarios)$/ }, ({ path }) => ({ path, namespace: "f" }));
    b.onLoad({ filter: /.*/, namespace: "f" }, () => ({ contents: "export function dibujarMermaidEn() {}" }));
  } }],
}).then((r) => r.outputFiles[0].text));

export const INDICE = [{ slug: "pcb", titulo: "PCB" }, { slug: "dos", titulo: "Dos" }];
export async function abrirEditor(t, { api = () => null, subida = () => [201], tablero = false, antes } = {}) {
  const consola = new VirtualConsole();
  const errores = [];
  consola.on("jsdomError", (e) => { if (!/navigation/i.test(String(e.message))) errores.push(e); });
  const w = new JSDOM(html, { url: `https://docs.example/demo/electronica/${tablero ? "" : "?p=pcb"}`, runScripts: "outside-only", virtualConsole: consola, pretendToBeVisual: true }).window;
  const $ = (s) => w.document.querySelector(s);
  w.HTMLDialogElement.prototype.showModal ??= function () { this.setAttribute("open", ""); };
  w.HTMLDialogElement.prototype.close ??= function () { this.removeAttribute("open"); this.dispatchEvent(new w.Event("close")); };
  w.matchMedia = () => Object.assign(new w.EventTarget(), { matches: false });
  w.File.prototype.arrayBuffer ??= async function () { return new ArrayBuffer(0); };
  // Los archivos de prueba no llevan contenido: su comienzo es el de su tipo.
  w.File.prototype.slice = function () { return { arrayBuffer: async () => new TextEncoder().encode(/\.pdf$/i.test(this.name) ? "%PDF-" : "1234ftyp").buffer }; };
  // Las esperas que pide el servidor (segundos) se adelantan; lo demás corre a su ritmo.
  const reloj = w.setTimeout.bind(w);
  const esperas = [];
  w.setTimeout = (fn, ms, ...x) => reloj(fn, ms >= 1000 && ms !== 45_000 && ms !== 20_000 && !(ms === 5000) ? (esperas.push(ms), 5) : ms, ...x);
  const pedidos = [];
  w.fetch = async (u, init = {}) => {
    const url = new URL(u, w.location.href);
    pedidos.push(`${init.method ?? "GET"} ${url.pathname}${url.search}`);
    const propia = await api(url, init);
    if (propia) return propia;
    const r = (json) => ({ ok: true, status: 200, headers: new Headers(), json: async () => json });
    if (url.searchParams.has("pagina")) return r({ yo: "edi", editable: true, pagina: { slug: "pcb", titulo: "PCB", md: "# PCB\n\nTexto\n", autor: "edi", actualizado: "2026-12-03T00:00:00.000Z", version: 3 } });
    return r({ yo: "edi", editable: true, paginas: INDICE });
  };
  const envios = [];
  w.XMLHttpRequest = class {
    upload = {};
    open(_m, u) { this.q = new URL(u, w.location.href).searchParams; }
    setRequestHeader() {}
    getResponseHeader(k) { return this.cabeceras?.[k.toLowerCase()] ?? null; }
    abort() { this.cortado = true; this.onabort?.(); }
    send(archivo) {
      const e = { id: this.q.get("id"), nombre: this.q.get("nombre"), archivo };
      envios.push(e);
      reloj(async () => {
        const r = await subida(e, envios.length);
        if (this.cortado) return;
        if (r === "red") return this.onerror();
        [this.status, this.cabeceras] = r;
        this.onload();
      }, 1);
    }
  };
  antes?.(w);
  t.after(() => { w.close(); assert.deepEqual(errores, []); });
  w.eval(await script());
  const hasta = async (cond, que) => {
    for (let i = 0; i < 300; i++) { if (cond()) return; await new Promise((r) => setTimeout(r, 5)); }
    assert.fail(`no llegó: ${que}`);
  };
  if (!tablero) await hasta(() => /Texto/.test($("[data-hw-lectura]").textContent), "la página pintada");
  return {
    w, $, pedidos, envios, esperas, hasta,
    async editar() {
      $("[data-hw-editar]").click();
      await hasta(() => !$(".hw-editor-cuerpo").hidden && !$("[data-hw-guardar]").disabled, "el modo Markdown");
      $("#hw-md").value = "";
    },
    elegir(nombres, sel = "[data-hw-archivo-imagen]") {
      const files = nombres.map((n) => (typeof n === "string" ? new w.File(["x"], n) : n));
      Object.defineProperty($(sel), "files", { value: files, configurable: true });
      $(sel).dispatchEvent(new w.Event("change"));
    },
    tecla: (el, key) => el.dispatchEvent(new w.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })),
    libre: () => hasta(() => !$("[data-hw-guardar]").disabled, "que acaben las subidas"),
  };
}
