// Maneja el Chrome ya instalado por el protocolo de DevTools (CDP), sin paquetes: `fetch` y `WebSocket` son de Node.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const espera = (ms) => new Promise((r) => setTimeout(r, ms));

/** Ruta del Chrome o Chromium instalado, o null. CHROME_PATH manda. */
export function buscarChrome(env = process.env) {
  const win = [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].filter(Boolean).flatMap((d) => [join(d, "Google/Chrome/Application/chrome.exe"), join(d, "Microsoft/Edge/Application/msedge.exe")]);
  const rutas = [env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", ...win];
  return rutas.find((r) => r && existsSync(r)) ?? null;
}

export const PANTALLAS = {
  escritorio: { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false },
  telefono: { width: 390, height: 844, deviceScaleFactor: 2, mobile: true },
};

// Nombre de tecla → lo que CDP pide. Las letras se escriben con `escribir`.
const TECLAS = {
  Tab: { code: "Tab", windowsVirtualKeyCode: 9 },
  Enter: { code: "Enter", windowsVirtualKeyCode: 13, text: "\r" },
  Escape: { code: "Escape", windowsVirtualKeyCode: 27 },
  " ": { code: "Space", windowsVirtualKeyCode: 32, text: " " },
  Backspace: { code: "Backspace", windowsVirtualKeyCode: 8 },
  ArrowUp: { code: "ArrowUp", windowsVirtualKeyCode: 38 },
  ArrowDown: { code: "ArrowDown", windowsVirtualKeyCode: 40 },
  ArrowLeft: { code: "ArrowLeft", windowsVirtualKeyCode: 37 },
  ArrowRight: { code: "ArrowRight", windowsVirtualKeyCode: 39 },
  Home: { code: "Home", windowsVirtualKeyCode: 36 },
  End: { code: "End", windowsVirtualKeyCode: 35 },
  k: { code: "KeyK", windowsVirtualKeyCode: 75 },
  s: { code: "KeyS", windowsVirtualKeyCode: 83 },
  "/": { code: "Slash", windowsVirtualKeyCode: 191, text: "/" },
};
const MODS = { alt: 1, ctrl: 2, meta: 4, shift: 8 };

export async function abrirChrome(ruta = buscarChrome()) {
  if (!ruta) throw new Error("No hay Chrome instalado (CHROME_PATH lo indica)");
  const perfil = mkdtempSync(join(tmpdir(), "vtdocs-chrome-"));
  const proceso = spawn(ruta, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${perfil}`, "--no-first-run", "--no-default-browser-check", "--disable-background-networking", "--disable-component-update", "--disable-sync", "--enable-unsafe-swiftshader", "--use-angle=swiftshader", ...(process.env.CI ? ["--no-sandbox"] : []), "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  const ws = await new Promise((ok, mal) => {
    let texto = "";
    const t = setTimeout(() => mal(new Error(`Chrome no arrancó\n${texto}`)), 30000);
    proceso.stderr.on("data", (d) => {
      texto += d;
      const m = /ws:\/\/\S+/.exec(texto);
      if (m) ok((clearTimeout(t), m[0]));
    });
    proceso.once("exit", (c) => mal((clearTimeout(t), new Error(`Chrome terminó con ${c}\n${texto}`))));
  });
  const socket = new WebSocket(ws);
  await new Promise((ok, mal) => ((socket.onopen = ok), (socket.onerror = mal)));
  let n = 0;
  const pendientes = new Map();
  const oyentes = new Map(); // sesión → función
  socket.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) {
      const p = pendientes.get(m.id);
      pendientes.delete(m.id);
      if (m.error) p.mal(new Error(`${p.metodo}: ${m.error.message}`));
      else p.ok(m.result);
    } else oyentes.get(m.sessionId)?.(m.method, m.params);
  };
  const enviar = (metodo, params = {}, sessionId) =>
    new Promise((ok, mal) => {
      pendientes.set(++n, { ok, mal, metodo });
      socket.send(JSON.stringify({ id: n, method: metodo, params, sessionId }));
    });

  return {
    /** Página nueva en un perfil vacío (sin cookies, cachés ni service worker de otra prueba). */
    async pagina({ pantalla, cookie, origen }) {
      const { browserContextId } = await enviar("Target.createBrowserContext");
      const { targetId } = await enviar("Target.createTarget", { url: "about:blank", browserContextId });
      const { sessionId } = await enviar("Target.attachToTarget", { targetId, flatten: true });
      const p = new Pagina((m, a) => enviar(m, a, sessionId), origen);
      oyentes.set(sessionId, (m, a) => p.evento(m, a));
      for (const d of ["Page", "Runtime", "Log", "Network", "DOM"]) await p.cdp(`${d}.enable`);
      await p.cdp("Emulation.setDeviceMetricsOverride", PANTALLAS[pantalla]);
      if (PANTALLAS[pantalla].mobile) await p.cdp("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
      // Varias páginas a la vez: cada una se comporta como la ventana activa.
      await p.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
      // Sin animaciones: lo que se mide es el estado final.
      await p.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
      if (cookie) await p.cdp("Network.setCookie", { ...cookie, url: origen, httpOnly: true, secure: true, sameSite: "Lax" });
      p.cerrar = async () => {
        oyentes.delete(sessionId);
        await enviar("Target.disposeBrowserContext", { browserContextId }).catch(() => {});
      };
      return p;
    },
    async cerrar() {
      const fin = new Promise((r) => proceso.once("exit", r));
      await enviar("Browser.close").catch(() => {});
      await Promise.race([fin, espera(5000).then(() => proceso.kill("SIGKILL"))]);
      rmSync(perfil, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    },
  };
}

class Pagina {
  errores = [];
  #cargas = 0;
  constructor(cdp, origen) {
    this.cdp = cdp;
    this.origen = origen;
  }
  evento(metodo, a) {
    if (metodo === "Page.loadEventFired") this.#cargas++;
    else if (metodo === "Runtime.exceptionThrown") this.errores.push(`excepción: ${a.exceptionDetails.exception?.description ?? a.exceptionDetails.text}`);
    else if (metodo === "Runtime.consoleAPICalled" && a.type === "error") this.errores.push(`console.error: ${a.args.map((x) => x.value ?? x.description).join(" ")}`);
    else if (metodo === "Log.entryAdded" && a.entry.level === "error") this.errores.push(`${a.entry.source}: ${a.entry.text} ${a.entry.url ?? ""}`);
    else if (metodo === "Page.javascriptDialogOpening") {
      this.dialogos = [...(this.dialogos ?? []), a.message];
      void this.cdp("Page.handleJavaScriptDialog", { accept: true });
    }
  }
  /** Ejecuta `fn` en la página con argumentos que se puedan pasar a JSON. */
  async evaluar(fn, ...args) {
    const { result, exceptionDetails } = await this.cdp("Runtime.evaluate", { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true, userGesture: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }
  /** Espera a que `fn` devuelva algo verdadero (que se pueda pasar a JSON) y lo devuelve. */
  async hasta(fn, ...args) {
    const limite = Date.now() + 20000;
    let ultimo;
    while (Date.now() < limite) {
      try {
        const v = await this.evaluar(fn, ...args);
        if (v) return v;
      } catch (e) {
        ultimo = e; // entre dos páginas no hay dónde evaluar
      }
      await espera(50);
    }
    throw new Error(`No se cumplió en 20 s: ${fn} ${JSON.stringify(args)}${ultimo ? `\n${ultimo.message}` : ""}`);
  }
  async ir(ruta) {
    const antes = this.#cargas;
    const { errorText } = await this.cdp("Page.navigate", { url: this.origen + ruta });
    if (errorText) throw new Error(`${ruta}: ${errorText}`);
    await this.cargada(antes);
  }
  get cargas() {
    return this.#cargas;
  }
  async cargada(antes) {
    for (let i = 0; this.#cargas <= antes; i++) {
      if (i > 300) throw new Error("La página no terminó de cargar");
      await espera(50);
    }
    await this.quieta();
  }
  /** Dos cuadros seguidos y un respiro: el foco y el desplazamiento ya se aplicaron. */
  async quieta(ms = 80) {
    await espera(ms);
    await this.evaluar(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))).catch(() => {});
  }
  async tecla(nombre, ...mods) {
    const { text, ...t } = TECLAS[nombre];
    const modifiers = mods.reduce((s, m) => s | MODS[m], 0);
    const conTexto = text && !(modifiers & ~MODS.shift) ? { text } : {};
    await this.cdp("Input.dispatchKeyEvent", { type: conTexto.text ? "keyDown" : "rawKeyDown", key: nombre, modifiers, ...t, ...conTexto });
    await this.cdp("Input.dispatchKeyEvent", { type: "keyUp", key: nombre, modifiers, ...t });
    await this.quieta();
  }
  async escribir(texto) {
    for (const c of texto) {
      await this.cdp("Input.dispatchKeyEvent", { type: "keyDown", key: c, text: c });
      await this.cdp("Input.dispatchKeyEvent", { type: "keyUp", key: c });
    }
    await this.quieta();
  }
  async enfocar(selector) {
    const ok = await this.evaluar((s) => {
      const el = [...document.querySelectorAll(s)].find((e) => e.getClientRects().length && getComputedStyle(e).visibility !== "hidden");
      el?.focus();
      return Boolean(el) && document.activeElement === el;
    }, selector);
    if (!ok) throw new Error(`${selector} no se pudo enfocar`);
    await this.quieta();
  }
  /** Tab hasta que el nombre de lo enfocado cumpla `patron`; así se llega como llega quien no usa ratón. */
  async tabHasta(patron, max = 40) {
    const vistos = [];
    for (let i = 0; i < max; i++) {
      await this.tecla("Tab");
      const f = await this.foco();
      if (f && patron.test(f.nombre)) return f;
      vistos.push(f?.nombre ?? "(nada)");
    }
    throw new Error(`Con Tab no se llega a ${patron}: ${vistos.join(" · ")}`);
  }
  /** Clic de verdad, en el centro del elemento. Falla si otra cosa lo tapa. */
  async clic(selector) {
    const p = await this.evaluar((s) => {
      const el = document.querySelector(s);
      if (!el) return { mal: "no existe" };
      el.scrollIntoView({ block: "center", inline: "center" });
      const r = el.getBoundingClientRect();
      const [x, y] = [r.x + r.width / 2, r.y + r.height / 2];
      const encima = document.elementFromPoint(x, y);
      return r.width && encima && (el.contains(encima) || encima.contains(el)) ? { x, y } : { mal: `lo tapa ${encima?.outerHTML.slice(0, 120)}` };
    }, selector);
    if (p.mal) throw new Error(`${selector}: ${p.mal}`);
    for (const type of ["mousePressed", "mouseReleased"]) await this.cdp("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, button: "left", clickCount: 1 });
    await this.quieta();
  }
  /** Lo que tiene el foco: quién es, si se ve entero, si algo lo tapa y si el foco se nota. */
  foco() {
    return this.evaluar(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const r = el.getBoundingClientRect();
      const e = getComputedStyle(el);
      const { innerWidth: w, innerHeight: h } = window;
      const x = Math.min(Math.max(r.x + Math.min(r.width / 2, 20), 0), w - 1);
      const y = Math.min(Math.max(r.y + Math.min(r.height / 2, 20), 0), h - 1);
      const encima = document.elementFromPoint(x, y);
      const nombre = (el.getAttribute("aria-label") || el.labels?.[0]?.textContent || el.textContent || el.placeholder || "").trim().replace(/\s+/g, " ").slice(0, 60);
      return {
        etiqueta: `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${[...el.classList].slice(0, 2).map((c) => `.${c}`).join("")}`,
        nombre,
        rect: [r.x, r.y, r.width, r.height].map(Math.round),
        fuera: r.right <= 0 || r.bottom <= 0 || r.x >= w || r.y >= h || !r.width || !r.height,
        tapado: encima && !el.contains(encima) && !encima.contains(el) ? `${encima.tagName.toLowerCase()}.${encima.className}`.slice(0, 80) : null,
        contorno: e.outlineStyle !== "none" && parseFloat(e.outlineWidth) > 0 ? `${e.outlineWidth} ${e.outlineColor}` : null,
        sombra: e.boxShadow === "none" ? null : e.boxShadow.slice(0, 60),
        recortado: (() => {
          const margen = parseFloat(e.outlineWidth) + parseFloat(e.outlineOffset) || 0;
          for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
            if (getComputedStyle(p).overflowX === "visible") continue;
            const c = p.getBoundingClientRect();
            return r.right + margen > c.right + 0.5 && r.right <= c.right + 0.5 ? `${p.tagName.toLowerCase()}.${p.className}` : null;
          }
          return null;
        })(),
      };
    });
  }
  /** Lo que se sale de la pantalla a lo ancho sin estar dentro de algo que se pueda deslizar. */
  desbordes() {
    return this.evaluar(() => {
      const w = document.documentElement.clientWidth;
      const malos = [];
      const deslizable = (el) => {
        for (let p = el.parentElement; p; p = p.parentElement) {
          const o = getComputedStyle(p).overflowX;
          if (o !== "visible") return true;
        }
        return false;
      };
      const raiz = document.querySelector("dialog[open]") ?? document.body;
      for (const el of raiz.querySelectorAll("*")) {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height || (r.right <= w + 1 && r.x >= -1) || r.right <= 0) continue;
        if (getComputedStyle(el).visibility === "hidden" || deslizable(el)) continue;
        malos.push(`${el.tagName.toLowerCase()}.${el.className?.baseVal ?? el.className} ${Math.round(r.x)}–${Math.round(r.right)}`.slice(0, 120));
      }
      return { ancho: document.documentElement.scrollWidth - w, malos: malos.slice(0, 8) };
    });
  }
  async captura(archivo) {
    const { data } = await this.cdp("Page.captureScreenshot", { format: "png" });
    mkdirSync(join(archivo, ".."), { recursive: true });
    writeFileSync(archivo, Buffer.from(data, "base64"));
  }
}
