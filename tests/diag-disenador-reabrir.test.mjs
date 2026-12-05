// Lote diag-disenador-reabrir (sub-lote B del diseñador de Mermaid). Contrato que fijan estos tests (la parte de Crepe va en
// diag-disenador-reabrir-editor.test.mjs):
//   - `vistaBloque(html, "mermaid", texto, { editable, doc? })` devuelve un elemento (nunca una cadena):
//       <figure class="hw-mermaid-previa" role="group" aria-label="Diagrama Mermaid">
//         <pre><code class="language-mermaid">texto</code></pre>
//         <button type="button" class="btn hw-mermaid-editar" data-mermaid-editar>Editar diagrama</button>   (solo si editable)
//       </figure>
//     El texto entra con textContent. Con texto en blanco o sin documento devuelve null (se queda como código).
//   - La lectura y la vista previa del editor de Markdown (el renderizador de hardware-md.ts) no ganan ningún botón.
//   - Estilos de la figura y del botón en `src/styles/editor-visual.css`, con los tokens del tema.
//   - Arreglos del diseñador (sub-lote A): ligaduras apagadas en el texto, `cambiarForma` escapa `#` y `|` sin doble escape,
//     la vista previa es un grupo nombrado por su rótulo, una sola regla `.mdis-vista`, pie pegajoso en pantallas estrechas,
//     botones sin efecto marcados como tales y aviso «Cargando vista previa…» hasta el primer dibujo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const ruta = (rel) => new URL(`../${rel}`, import.meta.url);
const leer = (rel) => readFileSync(ruta(rel), "utf8");
const sinComentarios = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
async function hasta(cond, mensaje, ms = 1500) {
  const fin = Date.now() + ms;
  for (;;) {
    const v = cond();
    if (v) return v;
    if (Date.now() > fin) assert.fail(`no ocurrió a tiempo: ${mensaje}`);
    await pausa(5);
  }
}
function ventana() {
  const win = new JSDOM("<!doctype html><html><body></body></html>", { url: "https://docs.example/uuv/electronica/", pretendToBeVisual: true }).window;
  // jsdom no implementa <dialog>: lo mínimo que usa el diseñador.
  const P = win.HTMLDialogElement.prototype;
  if (typeof P.showModal !== "function") {
    P.showModal = function () {
      this.setAttribute("open", "");
    };
    P.close = function () {
      if (!this.hasAttribute("open")) return;
      this.removeAttribute("open");
      this.dispatchEvent(new win.Event("close"));
    };
  }
  return win;
}
const { vistaBloque } = await import("../src/lib/editor-visual.ts");
const { crearRenderizador } = await import("../src/lib/hardware-md.ts");
const ops = await import("../src/lib/mermaid-disenador.ts");
const { abrirDisenador } = await import("../src/lib/mermaid-disenador-ui.ts");

const TEXTO = "flowchart LR\n  a --> b";
const HOSTIL = 'flowchart LR\n  x["</code></pre></figure><img src=x onerror=alert(1)><script>x</script>"] --> y\n  click x href "javascript:alert(1)"';

// ---------- 1. figura marcador de vistaBloque ----------

test("vistaBloque «mermaid» editable: figura marcador con el código como texto y el botón «Editar diagrama»", () => {
  const win = ventana();
  const { html } = crearRenderizador(win, { proyecto: "uuv" });
  for (const texto of [TEXTO, HOSTIL, "esto no es mermaid", "sequenceDiagram\n  Ana->>Luis: hola"]) {
    const fig = vistaBloque(html, "mermaid", texto, { editable: true, doc: win.document });
    assert.ok(fig && typeof fig === "object", `devuelve un elemento, no una cadena ni null: ${JSON.stringify(texto.slice(0, 20))}`);
    assert.ok(fig instanceof win.HTMLElement, "creado con el documento que recibe");
    assert.equal(fig.localName, "figure");
    assert.equal(fig.className, "hw-mermaid-previa");
    assert.equal(fig.getAttribute("role"), "group");
    assert.equal(fig.getAttribute("aria-label"), "Diagrama Mermaid");
    assert.deepEqual([...fig.querySelectorAll("*")].map((e) => e.localName).sort(), ["button", "code", "pre"], "pre, code y botón; nada más");
    const code = fig.querySelector("pre > code.language-mermaid");
    assert.ok(code, "el código va en <pre><code class=language-mermaid>");
    assert.equal(code.textContent, texto, "el texto del bloque, tal cual y como texto");
    assert.equal(code.children.length, 0);
    const b = fig.querySelector("button");
    assert.equal(b.parentElement, fig);
    assert.equal(b.getAttribute("type"), "button");
    assert.ok(b.hasAttribute("data-mermaid-editar"));
    assert.equal(b.textContent.trim(), "Editar diagrama");
    assert.ok(b.classList.contains("hw-mermaid-editar"));
    for (const el of [fig, ...fig.querySelectorAll("*")]) {
      for (const a of el.attributes) assert.doesNotMatch(a.name, /^(on|style$|href$|src$)/i, `atributo ${a.name} en <${el.localName}>`);
    }
  }
});

test("vistaBloque «mermaid» sin permiso de edición: la misma figura, sin ningún botón", () => {
  const win = ventana();
  const { html } = crearRenderizador(win, { proyecto: "uuv" });
  const fig = vistaBloque(html, "mermaid", HOSTIL, { editable: false, doc: win.document });
  assert.ok(fig instanceof win.HTMLElement);
  assert.equal(fig.className, "hw-mermaid-previa");
  assert.deepEqual([...fig.querySelectorAll("*")].map((e) => e.localName).sort(), ["code", "pre"]);
  assert.equal(fig.querySelector("pre > code.language-mermaid").textContent, HOSTIL);
  assert.equal(fig.querySelector("button, [data-mermaid-editar]"), null);
});

test("vistaBloque «mermaid»: en blanco o sin documento da null; no usa el renderizador ni toca los demás lenguajes", () => {
  const win = ventana();
  const { html } = crearRenderizador(win, { proyecto: "uuv" });
  for (const vacio of ["", "   ", "\n\n  \n"]) assert.equal(vistaBloque(html, "mermaid", vacio, { editable: true, doc: win.document }), null, JSON.stringify(vacio));
  // Este archivo no define `document` global: sin documento no hay con qué construir y no debe lanzar.
  assert.equal(typeof globalThis.document, "undefined");
  assert.equal(vistaBloque(html, "mermaid", TEXTO, { editable: true }), null);
  let llamadas = 0;
  const espia = (md) => (llamadas++, html(md));
  assert.ok(vistaBloque(espia, "mermaid", TEXTO, { editable: true, doc: win.document }));
  assert.equal(llamadas, 0, "la figura se construye con el DOM, sin pasar el texto por marked");
  assert.equal(vistaBloque(html, "python", "print(1)", { editable: true, doc: win.document }), null);
  assert.equal(vistaBloque(html, "Mermaid", TEXTO, { editable: true, doc: win.document }), null, "solo el lenguaje exacto «mermaid»");
  assert.equal(vistaBloque(html, "flujo", "A -> B", { editable: true, doc: win.document })?.className, "hw-flujo", "flujo no cambia");
  const bom = vistaBloque(html, "bom", "referencia,descripcion,cantidad,costo_unitario\nR1,resistencia,1,0.5", { editable: true });
  assert.ok(typeof bom === "string" && bom.startsWith('<figure class="hw-bom">'), "las tarjetas de siempre siguen siendo cadenas");
});

test("lectura y vista previa del editor de Markdown: el renderizador no añade la figura marcador ni ningún botón", () => {
  const win = ventana();
  const { html } = crearRenderizador(win, { proyecto: "uuv" });
  const salida = html("Texto.\n\n```mermaid\n" + TEXTO + "\n```\n");
  assert.match(salida, /<pre><code class="language-mermaid">/, "sigue saliendo como <pre><code> para dibujarMermaidEn");
  assert.doesNotMatch(salida, /data-mermaid-editar|hw-mermaid-previa|hw-mermaid-editar|<button/);
  const md = leer("src/lib/hardware-md.ts");
  assert.doesNotMatch(md, /mermaid-editar|hw-mermaid-previa/, "hardware-md.ts no sabe del botón");
});

// ---------- 2. estilos de la figura en el editor visual ----------

const reglas = (css) => [...css.replace(/@media[^{]*\{/g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1].trim(), cuerpo: m[2] }));
const cuerpoDe = (lista, filtro) => lista.filter((r) => r.selector.split(",").some((s) => filtro(s.trim()))).map((r) => r.cuerpo).join(";");

test("editor-visual.css: la figura lleva el recuadro sobrio de hw-flujo y el botón se ve como botón, con foco visible y solo tokens", () => {
  const css = sinComentarios(leer("src/styles/editor-visual.css"));
  const lista = reglas(css);
  const figura = cuerpoDe(lista, (s) => /\.hw-mermaid-previa$/.test(s));
  assert.ok(figura, "hay una regla para .hw-mermaid-previa");
  assert.match(figura, /border:\s*1px\s+solid\s+var\(--line\)/);
  assert.match(figura, /border-radius:\s*8px/);
  assert.match(figura, /background(-color)?:\s*var\(--surface\)/);
  assert.match(figura, /padding:\s*\d/);
  assert.match(figura, /max-width:\s*100%|min-width:\s*0/, "no desborda la columna del editor");
  const svg = cuerpoDe(lista, (s) => /\.hw-mermaid-previa\b.*\bsvg$/.test(s));
  assert.match(svg, /max-width:\s*100%/, "el dibujo no pasa del ancho de la figura");
  const boton = cuerpoDe(lista, (s) => /\.hw-mermaid-editar$/.test(s));
  assert.ok(boton, "hay una regla para .hw-mermaid-editar");
  assert.match(boton, /border:\s*1px\s+solid\s+var\(--line\)/, "Crepe quita el borde a los botones del editor: se repone");
  assert.match(boton, /background(-color)?:\s*var\(--surface\)/);
  assert.match(boton, /color:\s*var\(--text\)/);
  assert.match(boton, /cursor:\s*pointer/);
  const foco = cuerpoDe(lista, (s) => /\.hw-mermaid-editar:focus-visible$/.test(s));
  assert.match(foco, /outline:\s*2px\s+solid\s+var\(--accent\)/, "foco visible");
  for (const r of lista.filter((x) => /hw-mermaid-/.test(x.selector))) {
    for (const s of r.selector.split(",").filter((x) => /hw-mermaid-/.test(x))) assert.match(s, /\.hw-visual\b/, `bajo .hw-visual: ${s.trim()}`);
    assert.doesNotMatch(r.cuerpo, /#[0-9a-f]{3,8}\b|\b(rgba?|hsla?)\(|:\s*(white|black)\b/i, `sin colores fijos: ${r.selector}`);
    assert.doesNotMatch(r.cuerpo, /!important|box-shadow|gradient|transition|animation/, `sobrio: ${r.selector}`);
  }
  assert.doesNotMatch(leer("src/styles/global.css"), /hw-mermaid-/, "global.css no se toca");
});

// ---------- 3. arreglos del diseñador: operaciones ----------

test("cambiarForma: al poner la etiqueta entre comillas escapa «#», «|» y las comillas, sin escapar dos veces lo ya escapado", () => {
  const { cambiarForma, listarNodos, mostrarEtiqueta, limpiarEtiqueta } = ops;
  const T = ["flowchart LR", '  A[di "hola" y más] --> B[a|b]', "  C[Motor #1]", '  D["Motor #35;1 #quot;x#quot; #lt;y#gt; a#124;b"]', "  E[Bomba 24 V]"].join("\n");
  const l = (t, i) => t.split("\n")[i];
  assert.equal(l(cambiarForma(T, "A", "rombo"), 1), '  A{"di #quot;hola#quot; y más"} --> B[a|b]');
  assert.equal(l(cambiarForma(T, "B", "rombo"), 1), '  A[di "hola" y más] --> B{"a#124;b"}', "la barra no puede quedar suelta dentro de la etiqueta");
  assert.equal(l(cambiarForma(T, "C", "circulo"), 2), '  C(("Motor #35;1"))', "una almohadilla suelta se escapa");
  assert.equal(l(cambiarForma(T, "D", "redondeado"), 3), '  D("Motor #35;1 #quot;x#quot; #lt;y#gt; a#124;b")', "lo que ya escribió limpiarEtiqueta no se escapa otra vez");
  assert.equal(l(cambiarForma(T, "E", "rombo"), 4), '  E{"Bomba 24 V"}', "una etiqueta normal no cambia");
  // Ida y vuelta con lo que escribe «Añadir nodo»: cambiar la forma no altera la etiqueta.
  for (const cruda of ["Motor #1", "a|b", 'di "hola"', "5 > 3 < 9", "#quot;", "100% #35;"]) {
    const base = ops.anadirNodo("flowchart LR\n  a --> b", cruda);
    const cambiado = cambiarForma(base, "n1", "rombo");
    assert.equal(cambiado.split("\n").at(-1), `  n1{"${limpiarEtiqueta(cruda)}"}`, cruda);
    assert.equal(mostrarEtiqueta(listarNodos(cambiado).find((n) => n.id === "n1").etiqueta), cruda);
  }
  // Idempotente y encadenable.
  const una = cambiarForma(T, "B", "rombo");
  assert.equal(cambiarForma(una, "B", "rombo"), una);
  assert.equal(l(cambiarForma(cambiarForma(una, "B", "circulo"), "B", "rectangulo"), 1), '  A[di "hola" y más] --> B["a#124;b"]');
  assert.equal(l(cambiarForma(cambiarForma(T, "C", "rombo"), "C", "circulo"), 2), '  C(("Motor #35;1"))');
  for (const id of ["A", "B", "C", "D", "E"]) {
    const t = cambiarForma(T, id, "rombo");
    assert.equal(t.split("\n").length, T.split("\n").length, "no añade líneas");
    assert.deepEqual(listarNodos(t).map((n) => n.id), ["A", "B", "C", "D", "E"], "los ids no cambian");
  }
});

// ---------- 4. arreglos del diseñador: panel ----------

function abrir(win, opciones = {}) {
  const promesa = abrirDisenador({ doc: win.document, retardo: 20, dibujar: async () => true, ...opciones });
  const d = win.document.querySelector("dialog.mermaid-disenador");
  assert.ok(d, "el diálogo existe");
  const campo = (nombre) => d.querySelector(`[name="${nombre}"]`);
  const boton = (accion) => d.querySelector(`[data-accion="${accion}"] button[data-hacer]`);
  const teclear = (nombre, valor) => {
    const c = campo(nombre);
    c.value = valor;
    c.dispatchEvent(new win.Event("input", { bubbles: true }));
  };
  const cerrar = async () => {
    d.querySelector('button[data-cerrar="cancelar"]').click();
    await promesa;
  };
  return { d, campo, boton, teclear, cerrar, estado: () => d.querySelector('[role="status"]') };
}
const sinEfecto = (b) => b.disabled || b.getAttribute("aria-disabled") === "true";

test("la vista previa es un grupo con nombre: role=group y aria-labelledby al rótulo «Vista previa»", async () => {
  const win = ventana();
  const p = abrir(win);
  const vista = p.d.querySelector(".mdis-vista");
  assert.equal(vista.getAttribute("role"), "group");
  const rotulo = win.document.getElementById(vista.getAttribute("aria-labelledby") ?? "");
  assert.ok(rotulo, "aria-labelledby apunta a un elemento que existe");
  assert.ok(rotulo.classList.contains("mdis-rotulo"));
  assert.equal(rotulo.textContent.trim(), "Vista previa");
  assert.ok(p.d.contains(rotulo));
  assert.equal(vista.getAttribute("aria-label"), "Vista previa", "se conserva el aria-label que ya fijaba el sub-lote A");
  await p.cerrar();
});

test("«Añadir nodo» se marca sin efecto (aria-disabled) con el campo en blanco y sigue enfocable; con texto se activa", async () => {
  const win = ventana();
  const p = abrir(win);
  const b = p.boton("nodo");
  assert.equal(b.getAttribute("aria-disabled"), "true", "al abrir el campo está vacío");
  assert.equal(b.disabled, false, "no se quita del orden de tabulación");
  const antes = p.campo("mermaid-texto").value;
  b.click();
  assert.equal(p.campo("mermaid-texto").value, antes, "pulsarlo en blanco no hace nada");
  p.teclear("nodo-texto", "Bomba");
  assert.notEqual(b.getAttribute("aria-disabled"), "true", "con texto se activa");
  p.teclear("nodo-texto", "   ");
  assert.equal(b.getAttribute("aria-disabled"), "true", "solo espacios cuenta como en blanco");
  p.teclear("nodo-texto", "Bomba");
  b.click();
  assert.equal(p.campo("mermaid-texto").value, ops.anadirNodo(antes, "Bomba"));
  assert.equal(p.campo("nodo-texto").value, "");
  assert.equal(b.getAttribute("aria-disabled"), "true", "tras añadir, el campo vuelve a estar vacío");
  // Fuera de un flowchart manda el `disabled` de siempre.
  p.teclear("mermaid-texto", "sequenceDiagram\n  Ana->>Luis: hola");
  assert.equal(b.disabled, true);
  await p.cerrar();
});

test("«Añadir flecha» y «Cambiar forma» quedan deshabilitados sin nodos y se habilitan al aparecer el primero", async () => {
  const win = ventana();
  const p = abrir(win, { texto: "flowchart LR" });
  assert.equal(p.boton("flecha").disabled, true, "sin nodos no hay flecha que añadir");
  assert.equal(p.boton("forma").disabled, true, "ni forma que cambiar");
  assert.equal(p.campo("nodo-texto").disabled, false, "el campo del nodo sigue activo");
  assert.equal(p.boton("nodo").disabled, false);
  assert.equal(p.d.querySelector(".mdis-nota").hidden, true, "es un flowchart: sin la nota");
  p.teclear("nodo-texto", "Bomba");
  p.boton("nodo").click();
  assert.equal(p.campo("mermaid-texto").value, 'flowchart LR\n  n1["Bomba"]');
  assert.equal(p.boton("flecha").disabled, false, "con un nodo ya se puede (de y a pueden ser el mismo)");
  assert.equal(p.boton("forma").disabled, false);
  p.teclear("mermaid-texto", "flowchart TD\n%% nada todavía");
  assert.equal(p.boton("flecha").disabled, true, "al quedarse sin nodos se vuelven a deshabilitar");
  assert.equal(p.boton("forma").disabled, true);
  p.teclear("mermaid-texto", "flowchart TD\n  a --> b");
  for (const c of p.d.querySelectorAll("[data-accion] :is(button, input, select)")) assert.equal(c.disabled, false, c.name || c.textContent);
  await p.cerrar();
});

test("aviso «Cargando vista previa…» en el role=status hasta que termina el primer dibujo", async () => {
  const win = ventana();
  const pendientes = [];
  const dibujar = (destino) =>
    new Promise((res) =>
      pendientes.push((ok) => {
        if (ok) destino.append(win.document.createElementNS("http://www.w3.org/2000/svg", "svg"));
        res(ok);
      }),
    );
  const p = abrir(win, { dibujar });
  assert.equal(p.d.querySelectorAll('[role="status"]').length, 1);
  assert.equal(p.estado().textContent.trim(), "Cargando vista previa…", "desde que se abre");
  assert.equal(p.estado().closest(".mdis-vista"), null, "fuera del lienzo");
  await hasta(() => pendientes.length === 1, "primer dibujo en curso");
  assert.equal(p.estado().textContent.trim(), "Cargando vista previa…");
  pendientes[0](true);
  await hasta(() => p.estado().textContent.trim() === "", "al terminar el dibujo el aviso se vacía");
  // En los dibujos siguientes no vuelve a salir.
  p.teclear("mermaid-texto", "flowchart LR\n  a --> c");
  await hasta(() => pendientes.length === 2, "segundo dibujo en curso");
  assert.equal(p.estado().textContent.trim(), "", "solo en la primera carga");
  pendientes[1](true);
  await p.cerrar();
  // Si el primer dibujo falla, el aviso pasa a ser el de error de siempre.
  const q = abrir(win, { dibujar, texto: "esto no" });
  assert.equal(q.estado().textContent.trim(), "Cargando vista previa…");
  await hasta(() => pendientes.length === 3, "primer dibujo del segundo panel");
  pendientes[2](false);
  await hasta(() => q.estado().textContent.trim() === "No se puede dibujar este texto.", "aviso de error");
  await q.cerrar();
});

// ---------- 5. arreglos del diseñador: estilos ----------

test("mermaid-disenador.css: sin ligaduras en el texto, una sola regla .mdis-vista, pie pegajoso en estrecho y botón sin efecto atenuado", () => {
  const css = sinComentarios(leer("src/styles/mermaid-disenador.css"));
  const lista = reglas(css);
  const area = cuerpoDe(lista, (s) => /^\.mermaid-disenador\s+textarea$/.test(s));
  assert.match(area, /font-variant-ligatures:\s*none/, "«-->» se ve como tres caracteres");
  const vistas = lista.filter((r) => r.selector === ".mermaid-disenador .mdis-vista");
  assert.equal(vistas.length, 1, "las dos reglas duplicadas de .mdis-vista se juntan");
  assert.match(vistas[0].cuerpo, /position:\s*relative/);
  assert.match(vistas[0].cuerpo, /overflow:\s*auto/);
  assert.match(vistas[0].cuerpo, /border:\s*1px\s+solid\s+var\(--line\)/);
  const medio = /@media\s*\(max-width:\s*(\d+)px\)\s*\{((?:[^{}]*\{[^{}]*\})+)\s*\}/.exec(css);
  assert.ok(medio, "hay un @media (max-width: …)");
  const pie = /\.mdis-pie\s*\{([^}]*)\}/.exec(medio[2])?.[1] ?? "";
  assert.match(pie, /position:\s*sticky/, "en pantallas estrechas «Usar diagrama» queda a la vista");
  assert.match(pie, /bottom:\s*0/);
  assert.match(pie, /background(-color)?:\s*var\(--surface\)/, "con fondo, para tapar lo que pasa por debajo");
  const pieBase = cuerpoDe(lista, (s) => /^\.mermaid-disenador\s+\.mdis-pie$/.test(s));
  assert.doesNotMatch(pieBase.replace(pie, ""), /position:\s*sticky/, "solo por debajo del corte");
  const atenuado = cuerpoDe(lista, (s) => /\.btn\[aria-disabled=["']?true["']?\]$/.test(s));
  assert.match(atenuado, /opacity:\s*0?\.\d+/, "el botón sin efecto se ve atenuado, como los deshabilitados");
  assert.match(atenuado, /cursor:\s*default/);
});

// ---------- 6. guardas ----------

const BASE = "b7e54adc5c1dfca7cb93d6f983b53ef3995abaf4";
const VETADOS = ["src/styles/global.css", "src/pages/[project]/[disciplina].astro", "src/scripts/hardware-editor.ts", "src/scripts/diagramas.ts", "app", "tools", "worker", "wrangler.jsonc", "wrangler.toml"];
const git = (...args) => execFileSync("git", args, { cwd: fileURLToPath(ruta(".")), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const hayBase = () => {
  try {
    git("cat-file", "-e", `${BASE}^{commit}`);
    git("merge-base", "--is-ancestor", BASE, "HEAD");
    return true;
  } catch {
    return false;
  }
};

test("guarda: los archivos vetados no cambian respecto a la base del lote, no hay dependencias nuevas y Mermaid sigue en strict", (t) => {
  const crepe = leer("src/lib/editor-visual-crepe.ts");
  assert.doesNotMatch(crepe, /innerHTML|outerHTML|insertAdjacentHTML|securityLevel|https?:\/\//, "ni marcado a mano ni otra configuración de Mermaid");
  assert.doesNotMatch(crepe, /import\(\s*["']mermaid["']\s*\)|from\s+["']mermaid["']/, "Mermaid solo se carga desde scripts/mermaid.ts");
  assert.equal((leer("src/scripts/mermaid.ts").match(/securityLevel/g) ?? []).length, 1, "una sola configuración de seguridad, en strict");
  assert.match(leer("src/scripts/mermaid.ts"), /securityLevel:\s*"strict"/);
  if (!hayBase()) return t.skip("el commit base del lote no está en este historial");
  const tocados = git("diff", "--name-only", BASE, "--", ...VETADOS.map((r) => `:(literal)${r}`)).split("\n").filter(Boolean);
  assert.deepEqual(tocados, [], "archivos vetados modificados");
  const antes = JSON.parse(git("show", `${BASE}:package.json`));
  const ahora = JSON.parse(leer("package.json"));
  assert.deepEqual(ahora.dependencies, antes.dependencies, "sin dependencias nuevas");
  assert.deepEqual(ahora.devDependencies, antes.devDependencies);
});
