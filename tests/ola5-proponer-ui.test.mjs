// Ola 5 · «Proponer cambio» en la página: flujo completo con el marcado real de src/components/ProponerWiki.astro en jsdom,
// un servidor falso y un editor falso. El editor de verdad se prueba en ola5-conservar-md.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { puedeProponer } from "../src/lib/puede-proponer.ts";
import { conectarProponer, NOTA_SIN_EDITOR, NOTA_TEXTO } from "../src/lib/proponer-wiki.ts";

const leer = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const MARCADO = leer("src/components/ProponerWiki.astro").replace(/^---[\s\S]*?\n---\r?\n/, "").replace("data-proyecto={proyecto} data-ruta={ruta}", 'data-proyecto="sub" data-ruta="a/b.md"').replace("href={editar}", 'href="https://github.com/org/wiki/edit/main/openwiki/a/b.md"');
const MD = "---\ntitle: B\n---\n\n# B\n\n*  uno\n*  dos\n";
const PR = { url: "https://github.com/org/wiki/pull/4", numero: 4, estado: "abierta" };
const turno = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); };

async function montar({ respuestas = {}, montarEditor, puede = true, md = MD } = {}) {
  assert.doesNotMatch(MARCADO, /[{}]/, "el marcado es estático");
  const { window } = new JSDOM(`<button data-pagina-menu-btn>⋯</button><button data-proponer-abrir hidden>Proponer cambio</button><article class="prose">x</article>${MARCADO}`, { url: "https://docs.ejemplo.dev/sub/a/b/" });
  const { document } = window;
  for (const d of document.querySelectorAll("dialog")) {
    d.showModal = () => d.setAttribute("open", "");
    d.close = () => d.removeAttribute("open");
  }
  const pedidos = [];
  const editores = [];
  const fetch = async (url, init) => {
    const cuerpo = init.body ? JSON.parse(init.body) : null;
    pedidos.push({ url, cuerpo, metodo: init.method ?? "GET" });
    const clave = !cuerpo ? (url.includes("ruta=") ? "leer" : "puede") : cuerpo.soloValidar ? "validar" : "enviar";
    const cola = respuestas[clave];
    const r = Array.isArray(cola) ? cola.shift() : cola;
    if (r === "red") throw new TypeError("sin red");
    const [status, json] = r ?? { puede: [200, { puede }], leer: [200, { md, sha: "a".repeat(40) }], validar: [200, { errores: [], avisos: [] }], enviar: [201, { propuesta: PR, repetida: false }] }[clave];
    return new Response(JSON.stringify(json), { status });
  };
  const falso = async (caja, texto) => {
    // Como el editor real: normaliza las viñetas.
    const e = { md: texto.replace(/^\*  /gm, "- "), destruido: false, getMarkdown: () => e.md, enfocar: () => {}, destruir: async () => void (e.destruido = true) };
    editores.push(e);
    return e;
  };
  const $ = (s) => document.querySelector(`[data-proponer-${s}]`);
  if (await puedeProponer(fetch, "sub")) conectarProponer({ raiz: $("raiz"), articulo: document.querySelector("article"), boton: $("abrir"), fetch, montar: montarEditor ?? falso });
  const pulsar = async (s) => { $(s).click(); await turno(); };
  const paso = () => [...document.querySelectorAll("[data-proponer-paso]")].filter((p) => !p.hidden).map((p) => p.dataset.proponerPaso).join();
  return { window, document, $, pulsar, paso, pedidos, editores, abrir: () => pulsar("abrir") };
}

test("el botón solo sale si el servidor dice que esta persona puede proponer", async () => {
  assert.equal((await montar()).$("abrir").hidden, false);
  assert.equal((await montar({ puede: false })).$("abrir").hidden, true);
  assert.equal((await montar({ respuestas: { puede: "red" } })).$("abrir").hidden, true);
  // Quien solo lee no descarga el editor ni la lógica: todo va en imports dinámicos.
  assert.deepEqual([...leer("src/scripts/proponer-wiki.ts").matchAll(/^import .* from "(.*)"/gm)].map((m) => m[1]), ["../lib/puede-proponer.ts"]);
});

test("abrir, cambiar, revisar y enviar: manda el texto completo sin repo ni rama, y enseña el enlace", async () => {
  const m = await montar();
  await m.abrir();
  assert.equal(m.paso(), "editar");
  assert.equal(m.document.querySelector("article").hidden, true);
  assert.equal(m.document.activeElement, m.$("titulo"), "el foco va al título del paso");
  m.editores[0].md = "# B\n\n- uno\n- tres\n";
  await m.pulsar("revisar");
  assert.equal(m.paso(), "revisar");
  assert.match(m.$("dif").textContent, /Quitado: .*dos[\s\S]*Añadido: .*tres/);
  m.$("nota").value = "Era tres";
  await m.pulsar("enviar");
  const envio = m.pedidos.at(-1).cuerpo;
  assert.deepEqual(Object.keys(envio).sort(), ["md", "nota", "proyecto", "ruta", "sha"]);
  assert.equal(envio.md, "---\ntitle: B\n---\n\n# B\n\n*  uno\n* tres\n", "la línea que no se tocó conserva sus bytes");
  assert.equal(m.paso(), "enviada");
  assert.equal(m.$("enlace").href, PR.url);
  assert.match(m.$("resultado").textContent, /n\.º 4/);
  await m.pulsar("cerrar");
  assert.equal(m.document.querySelector("article").hidden, false);
  assert.equal(m.editores[0].destruido, true);
});

test("sin cambios no se envía nada; doble clic en enviar manda una sola petición", async () => {
  const m = await montar();
  await m.abrir();
  await m.pulsar("revisar");
  assert.match(m.$("error").textContent, /no has cambiado nada/);
  assert.equal(m.pedidos.filter((p) => p.metodo === "POST").length, 0);
  m.editores[0].md += "\nMás\n";
  await m.pulsar("revisar");
  m.$("enviar").click();
  m.$("enviar").click();
  await turno();
  assert.equal(m.pedidos.filter((p) => p.cuerpo && !p.cuerpo.soloValidar).length, 1);
});

test("con errores no deja enviar y dice la línea; los avisos sí dejan. Nada entra como HTML", async () => {
  const m = await montar({ respuestas: { validar: [[200, { errores: [{ linea: 3, mensaje: "<img src=x>" }], avisos: [] }], [200, { errores: [], avisos: [{ linea: 1, mensaje: "Ojo" }] }]] } });
  await m.abrir();
  m.editores[0].md += "\nMás\n";
  await m.pulsar("revisar");
  assert.equal(m.document.querySelector('[data-proponer-grupo="errores"] li').textContent, "Línea 3: <img src=x>");
  assert.equal(m.$("raiz").querySelector("img"), null);
  assert.equal(m.$("enviar").hidden, true);
  await m.pulsar("volver");
  await m.pulsar("revisar");
  assert.equal(m.document.querySelector('[data-proponer-grupo="errores"]').hidden, true);
  assert.equal(m.$("enviar").hidden, false);
});

test("si el servidor rechaza el envío por validación, «Enviar» se oculta y el foco pasa al título", async () => {
  const m = await montar({ respuestas: { enviar: [[422, { codigo: "validacion", errores: [{ linea: 3, mensaje: "Cita rota" }], avisos: [] }]] } });
  await m.abrir();
  m.editores[0].md += "\nMás\n";
  await m.pulsar("revisar");
  m.$("enviar").focus();
  await m.pulsar("enviar");
  assert.deepEqual([m.paso(), m.$("enviar").hidden], ["revisar", true]);
  assert.equal(m.document.activeElement, m.$("titulo"));
  assert.match(m.$("estado").textContent, /Hay 1 problema que corregir/);
});

test("los avisos están montados desde el principio: vacíos no se ocultan, y el texto cambia dentro de ellos", async () => {
  const m = await montar({ respuestas: { enviar: ["red"] } });
  const estilo = m.document.createElement("style");
  const css = leer("src/styles/pagina.css");
  estilo.textContent = css.slice(css.indexOf("/* «Proponer cambio»"));
  m.document.head.append(estilo);
  const visibles = () => ["estado", "error"].map((s) => !m.$(s).hidden && m.window.getComputedStyle(m.$(s)).display !== "none");
  await m.abrir();
  assert.deepEqual([m.$("estado").textContent, m.$("error").textContent, ...visibles()], ["", "", true, true]);
  m.editores[0].md += "\nMás\n";
  await m.pulsar("revisar");
  await m.pulsar("enviar");
  assert.match(m.$("error").textContent, /no se duplica/);
  await m.pulsar("volver");
  assert.deepEqual([m.$("error").textContent, ...visibles()], ["", true, true]);
});

test("conflicto con una rama que quedó en GitHub: también se dice", async () => {
  const actual = { md: "# Otra\n", sha: "b".repeat(40) };
  const m = await montar({ respuestas: { enviar: [[409, { codigo: "conflicto", actual, rama: "portal/wiki-x", aviso: "En GitHub quedó la rama portal/wiki-x." }]] } });
  await m.abrir();
  m.editores[0].md += "\nMás\n";
  await m.pulsar("revisar");
  await m.pulsar("enviar");
  assert.equal(m.paso(), "conflicto");
  assert.match(m.$("error").textContent, /portal\/wiki-x/);
});

test("conflicto: no se pierde el texto, se comparan las versiones y se puede seguir sobre la nueva", async () => {
  const nueva = { md: "---\ntitle: B\n---\n\n# B\n\n*  uno\n*  dos\n*  de otra persona\n", sha: "b".repeat(40) };
  for (const [boton, espera] of [["usar-mio", /mío/], ["usar-nueva", /de otra persona/]]) {
    const m = await montar({ respuestas: { enviar: [[409, { codigo: "conflicto", actual: nueva }], [201, { propuesta: PR }]] } });
    await m.abrir();
    m.editores[0].md = "# B\n\n- uno\n- mío\n";
    await m.pulsar("revisar");
    await m.pulsar("enviar");
    assert.equal(m.paso(), "conflicto");
    assert.match(m.$("conflicto-dif").textContent, /de otra persona/);
    assert.match(m.$("mio").textContent, /mío/);
    await m.pulsar(boton);
    assert.equal(m.paso(), "editar");
    assert.match(m.editores.at(-1).md, espera);
    if (boton !== "usar-mio") continue;
    await m.pulsar("revisar");
    await m.pulsar("enviar");
    assert.equal(m.pedidos.at(-1).cuerpo.sha, nueva.sha);
    assert.equal(m.paso(), "enviada");
  }
});

test("red caída o envío a medias: se queda en la revisión, explica y repetir manda lo mismo", async () => {
  const m = await montar({ respuestas: { enviar: ["red", [502, { codigo: "a-medias", error: "La propuesta quedó a medias: rama portal/wiki-x." }], [200, { propuesta: PR, repetida: true }]] } });
  await m.abrir();
  m.editores[0].md += "\nMás\n";
  await m.pulsar("revisar");
  await m.pulsar("enviar");
  assert.match(m.$("error").textContent, /no se duplica/);
  await m.pulsar("enviar");
  assert.match(m.$("error").textContent, /portal\/wiki-x/);
  await m.pulsar("enviar");
  assert.match(m.$("resultado").textContent, /Ya habías enviado este cambio .*compruébala en GitHub/);
  const envios = m.pedidos.filter((p) => p.cuerpo && !p.cuerpo.soloValidar).map((p) => JSON.stringify(p.cuerpo));
  assert.equal(new Set(envios).size, 1);
});

test("si el editor visual no sirve para la página o no carga, se edita como texto", async () => {
  const roto = async () => { throw new Error("sin chunk"); };
  const pierde = async () => ({ getMarkdown: () => "# Otra cosa\n", enfocar() {}, destruir: async () => {} });
  for (const [montarEditor, nota] of [[roto, NOTA_SIN_EDITOR], [pierde, NOTA_TEXTO]]) {
    const m = await montar({ montarEditor, md: MD.replace(/\n/g, "\r\n") });
    await m.abrir();
    assert.equal(m.$("texto-caja").hidden, false);
    assert.equal(m.$("nota-modo").textContent, nota);
    assert.equal(m.$("texto").value, MD, "el texto incluye el encabezado");
    m.$("texto").value = MD.replace("dos", "tres");
    await m.pulsar("revisar");
    assert.equal(m.pedidos.at(-1).cuerpo.md, MD.replace("dos", "tres").replace(/\n/g, "\r\n"), "se conservan los saltos de línea");
  }
});

test("no se pierde ni se envía sin revisar lo que se escribe mientras algo carga", async () => {
  let listo;
  const m = await montar({ montarEditor: () => new Promise((ok, mal) => (listo = mal)) });
  await m.abrir();
  assert.equal(m.$("texto").readOnly, true, "mientras carga el editor");
  listo(new Error("no carga"));
  for (let i = 0; i < 5; i++) await turno();
  assert.equal(m.$("texto").readOnly, false);
  m.$("texto").value += "uno\n";
  m.$("revisar").click();
  m.$("texto").value += "dos\n";
  for (let i = 0; i < 5; i++) await turno();
  assert.equal(m.paso(), "editar");
  assert.match(m.$("error").textContent, /Cambiaste el texto/);
  await m.pulsar("revisar");
  assert.equal(m.paso(), "revisar");
});

test("pasar a texto y volver a visual no cambia nada", async () => {
  const m = await montar();
  await m.abrir();
  await m.pulsar("modo");
  assert.equal(m.$("texto").value, MD);
  assert.equal(m.$("modo").getAttribute("aria-pressed"), "true");
  await m.pulsar("modo");
  assert.equal(m.$("visual").hidden, false);
  await m.pulsar("revisar");
  assert.match(m.$("error").textContent, /no has cambiado nada/);
});

test("cancelar con cambios pregunta; sin cambios cierra. No poder abrir deja el enlace a GitHub", async () => {
  const m = await montar();
  await m.abrir();
  m.editores[0].md += "\nMás\n";
  await m.pulsar("cancelar");
  assert.equal(m.document.querySelector("dialog").hasAttribute("open"), true);
  assert.equal(m.paso(), "editar");
  await m.pulsar("descartar-si");
  assert.equal(m.$("raiz").hidden, true);
  await m.abrir();
  await m.pulsar("cancelar");
  assert.equal(m.$("raiz").hidden, true);
  const f = await montar({ respuestas: { leer: [[413, { codigo: "solo-github", error: "Muy grande" }]] } });
  await f.abrir();
  assert.equal(f.paso(), "fallo");
  assert.equal(f.$("error").textContent, "Muy grande");
  assert.ok(f.document.querySelector('[data-proponer-paso="fallo"] a[href^="https://github.com/"]'));
});

test("accesible: cada campo tiene etiqueta, los avisos son regiones vivas y se explica una vez qué es un PR", () => {
  const { document } = new JSDOM(MARCADO).window;
  for (const t of document.querySelectorAll("textarea")) assert.ok(t.closest("label")?.textContent.trim());
  assert.ok(document.querySelector('[role="status"]') && document.querySelector('[role="alert"]'));
  for (const b of document.querySelectorAll("button")) assert.equal(b.getAttribute("type"), "button");
  assert.equal(document.body.textContent.split("pull request").length, 2);
  const css = leer("src/styles/pagina.css");
  const bloque = css.slice(css.indexOf("/* «Proponer cambio»"));
  assert.doesNotMatch(bloque, /#[0-9a-f]{3,6}\b|transition|animation/i, "colores del tema y sin movimiento");
});
