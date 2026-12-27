// Lote O3b: conexión de la interfaz de borradores con el editor de hardware y su página. Son guardas estructurales
// (sobre el fuente): el comportamiento se prueba en o3b-borradores-ui, o3b-borradores-almacen y o3b-conflicto, y lo
// que solo se ve en el navegador va en la verificación de la spec.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { sinComentarios } from "./fixtures/sin-comentarios.mjs";
import { sinLoPermitidoO4b } from "./fixtures/permitido-o4b.mjs";

const leer = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
// Las guardas estructurales miran el código de hardware-editor.ts y hardware-borradores.ts sin comentarios: un comentario no puede satisfacer
// ni esquivar una guarda. editorCrudo() solo para las comprobaciones de ausencia, que son más estrictas con comentarios.
const editorCrudo = () => `${leer("../src/scripts/hardware-editor.ts")}\n${leer("../src/scripts/hardware-borradores.ts")}`;
const editor = () => sinComentarios(editorCrudo());
const pagina = () => leer("../src/pages/[project]/[disciplina].astro");
const ui = () => leer("../src/lib/borradores-ui.ts");
// Control de rastro de la app anterior armado por partes, para que este archivo no lleve el literal (lo vigila c4 de
// quitar-app-rust). Límites de palabra: «electronica» es una disciplina real y no debe dar falso positivo.
const APP_ANTERIOR = ["\\b" + ["ta", "uri"].join(""), "\\b" + ["ru", "st"].join("") + "\\b", "\\b" + ["elec", "tron"].join("") + "\\b"];
const RASTRO_APP = new RegExp(APP_ANTERIOR.join("|"), "i");
const RASTRO_APP_O_ESCRITORIO = new RegExp([...APP_ANTERIOR, "\\bescritorio"].join("|"), "i");

test("o3b · el editor usa la lógica de borradores-ui y resolverConflicto", () => {
  const src = `${editor()}\n${sinComentarios(leer("../src/scripts/hardware-conflicto.ts"))}`;
  assert.match(editor(), /from "\.\.\/lib\/borradores-ui"/, "el editor la importa");
  assert.match(editor(), /const \{ abrirConflicto \} = conectarConflicto\(\{/, "y conecta el diálogo de conflicto");
  assert.match(src, /from "\.\.\/lib\/borradores-ui"/, "importa de ../lib/borradores-ui (sin extensión, como los demás)");
  for (const f of ["pintarContador", "resumenBorradores", "avisoCola", "avisoTrasGuardar", "borradorParaOfrecer", "textoOferta", "textoBotonOferta", "accionRecuperar", "avisoDescartar", "pintarComparacion"]) {
    assert.match(src, new RegExp(`\\b${f}\\(`), `el editor llama a ${f}`);
  }
  assert.match(src, /\bresolverConflicto\(/);
  assert.match(src, /\bdescartarBorrador\(/);
  assert.match(src, /\.congelados\(\)/, "«Descartar» mira si la sesión tiene algo en cola o en conflicto");
});

test("o3b · el PUT manual del editor manda el usuario de la sesión (solo si se conoce) y el autoguardado usa el candado de la cola", () => {
  const src = editor();
  // El PUT de guardar arma el cuerpo con cuerpoGuardar y el usuario de la sesión; que sin usuario no se mande la clave
  // lo prueba el test de comportamiento de cuerpoGuardar (tests/o3b-revision1.test.mjs).
  const i = src.indexOf("async function guardar(");
  assert.ok(i >= 0, "existe guardar");
  const g = src.slice(i, src.indexOf("\n  }\n", i));
  assert.match(g, /api\("PUT",\s*\{\s*cuerpo:\s*cuerpoGuardar\(\{[^}]*usuario:\s*borradores\.usuario[^}]*\}\)\s*\}\)/, "api(\"PUT\", { cuerpo: cuerpoGuardar({ …, usuario: borradores.usuario }) }) dentro de guardar");
  const auto = src.slice(src.indexOf("crearAutoguardado({"), src.indexOf("crearAutoguardado({") + 600);
  assert.match(auto, /locks:\s*navigator\.locks/, "crearAutoguardado recibe navigator.locks");
  assert.match(src, /abrirAlmacen\([^)]*alCerrar/s, "abrirAlmacen con alCerrar para avisar si otra pestaña cierra la base");
  // O4c r1: el aviso sale de mensajeCierreAlmacen (cerrada → MENSAJE_ALMACEN_CERRADO, borrada → MENSAJE_ALMACEN_BORRADO).
  assert.match(src, /MENSAJE_ALMACEN_CERRADO|avisar\(mensajeCierreAlmacen\(/, "el cierre del almacén avisa al usuario");
});

test("o3b · (O4c r1) mensajeCierreAlmacen da MENSAJE_ALMACEN_CERRADO cuando otra pestaña cierra la base sin borrarla", async () => {
  const ui = await import("../src/lib/borradores-ui.ts");
  assert.equal(ui.mensajeCierreAlmacen({ borrada: false }), ui.MENSAJE_ALMACEN_CERRADO);
});

test("o3b · la cola conectada al editor pinta su aviso y el contador después de cada ejecución", () => {
  const src = editor();
  assert.doesNotMatch(src, /conectarCola\(conSenal\(window\), conSenal\(document\), cola\)/, "la cola conectada envuelve ejecutar() para pintar el aviso y el contador");
  assert.match(src, /avisoCola\(/);
  assert.match(src, /refrescarBorradores|pintarBorradores/, "una función que vuelve a contar y pintar");
});

test("o3b · nada nuevo con HTML: el editor y borradores-ui solo pintan texto", () => {
  for (const [rel, src] of [
    ["hardware-editor.ts", editorCrudo()],
    ["borradores-ui.ts", ui()],
  ]) {
    assert.doesNotMatch(src, /innerHTML|outerHTML|insertAdjacentHTML|setHTMLUnsafe|createContextualFragment|document\.write/, rel);
  }
  const u = ui();
  assert.doesNotMatch(u, /authorization/i);
  assert.doesNotMatch(u, /localStorage|sessionStorage|document\.cookie|docs_session|vts_/);
  assert.doesNotMatch(u, /https?:\/\//);
  assert.doesNotMatch(u, RASTRO_APP_O_ESCRITORIO, "no nombra la app anterior ni su tecnología");
  assert.match(u, /from "\.\/borradores\.ts"/, "los imports relativos de src/lib llevan .ts");
});

test("o3b · la página tiene el contador (.badge), el aviso de borradores, la oferta al reabrir y el diálogo de conflicto", () => {
  const src = pagina();
  assert.match(src, /<span[^>]*class="badge badge-borradores"[^>]*data-hw-borradores-contador[^>]*hidden/, "contador con .badge, oculto al empezar");
  assert.match(src, /data-hw-borradores-aviso[^>]*role="status"|role="status"[^>]*data-hw-borradores-aviso/, "aviso de borradores en una región que se anuncia");
  assert.match(src, /data-hw-oferta[\s>]/);
  assert.match(src, /data-hw-oferta-texto/);
  assert.match(src, /<button type="button"[^>]*data-hw-oferta-recuperar[^>]*>Recuperar<\/button>/);
  assert.match(src, /<button type="button"[^>]*data-hw-oferta-descartar[^>]*>Descartar<\/button>/);
  assert.match(src, /<dialog[^>]*id="hw-conflicto"[^>]*aria-labelledby="hw-conflicto-titulo"/);
  assert.match(src, /<pre[^>]*data-hw-conflicto-mia[^>]*tabindex="0"/, "las versiones se pueden recorrer con el teclado");
  assert.match(src, /<pre[^>]*data-hw-conflicto-servidor[^>]*tabindex="0"/);
  assert.match(src, /data-hw-usar-mia[^>]*>Usar la mía<\/button>/);
  assert.match(src, /data-hw-usar-servidor[^>]*>Usar la del servidor<\/button>/);
  assert.match(src, /data-hw-conflicto-error[^>]*role="alert"/);
  assert.match(src, /data-hw-descartar-texto/, "el texto del diálogo de descartar se puede cambiar (aviso de cola o conflicto)");
  assert.doesNotMatch(src, RASTRO_APP);
});

test("o3b · estilos: insignia de borradores con tokens del tema y versiones del conflicto legibles en 375 px", () => {
  const css = leer("../src/styles/global.css");
  assert.match(css, /\.badge-borradores\s*\{[^}]*var\(--warn\)/, ".badge-borradores usa el token --warn");
  const bloque = css.match(/\.hw-conflicto[^{]*pre[^{]*\{[^}]*\}/)?.[0] ?? "";
  assert.match(bloque, /white-space:\s*pre-wrap/, "el texto se parte en líneas");
  assert.match(bloque, /overflow-wrap:\s*anywhere/, "sin desbordar en 375 px");
  assert.match(bloque, /overflow:\s*auto/);
  assert.match(css, /\.hw-conflicto-versiones\s*\{[^}]*display:\s*grid/);
});

test("o3b · no toca los archivos compartidos con O2b", () => {
  for (const rel of ["../public/sw.js", "../src/lib/pwa.ts", "../src/lib/descarga.ts", "../src/layouts/Base.astro", "../worker/index.mjs"]) {
    const url = new URL(rel, import.meta.url);
    if (!existsSync(url)) continue;
    // O4b: «Salir» (pwa.ts y su diálogo en Base.astro) borra la base de borradores; solo eso se admite (ver la fixture).
    const src = sinLoPermitidoO4b(rel, readFileSync(url, "utf8"));
    assert.doesNotMatch(src, /borradores|resolverConflicto|badge-borradores/, rel);
  }
});
