// «Coincidencias exactas»: índice de códigos que se escribe al compilar y búsqueda en el navegador.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { indiceCodigos, seccionesConCodigos } from "../tools/indice-codigos.mjs";
import { buscarCodigos, leerIndice, leerTitulos, pareceCodigo } from "../src/lib/busqueda-codigos.ts";

const pagina = (cuerpo, attrs = "") => `<body ${attrs}><nav>/fuera_de_zona</nav><main data-pagefind-body>${cuerpo}</main></body>`;

test("índice: códigos por sección, etiquetas seguidas por separado y nada de lo ignorado", () => {
  const { titulo, secciones } = seccionesConCodigos(pagina(`<h1>Control</h1><p>Usa <code>uuv_control</code></p>
    <h2 id="topics">Topics</h2><ul><li><code>/pose</code><code>/joy</code></li></ul>
    <pre><code><span>addr = 0x</span><span>1F</span></code></pre>
    <p data-pagefind-ignore>/ignorado</p>`));
  assert.equal(titulo, "Control");
  assert.deepEqual(secciones, [
    { ancla: "", seccion: "", codigos: ["uuv_control"] },
    { ancla: "topics", seccion: "Topics", codigos: ["/pose", "/joy", "0x1F"] },
  ]);
});

test("índice: los proyectos restringidos y las páginas que Pagefind ignora no entran", () => {
  const dist = mkdtempSync(join(tmpdir(), "codigos-"));
  try {
    for (const id of ["uuv", "Secreto", "ignorada"]) {
      mkdirSync(join(dist, id), { recursive: true });
      writeFileSync(join(dist, id, "index.html"), pagina("<h1>X</h1><p>/pose</p>", id === "ignorada" ? 'data-pagefind-ignore="all"' : ""));
    }
    writeFileSync(join(dist, "index.html"), "<body><p>/pose</p></body>");
    // Sin códigos también se puede sugerir por el título.
    mkdirSync(join(dist, "uuv", "plan"));
    writeFileSync(join(dist, "uuv", "plan", "index.html"), pagina("<h1>Plan de pruebas</h1><p>Texto</p>"));
    const indice = indiceCodigos(dist, { secreto: [] });
    assert.deepEqual(indice.paginas.map((p) => p.ruta), ["/uuv/"]);
    assert.deepEqual(leerTitulos(indice), [{ ruta: "/uuv/", titulo: "X" }, { ruta: "/uuv/plan/", titulo: "Plan de pruebas" }]);
    assert.deepEqual(leerTitulos({ v: 1, paginas: [] }), []);
  } finally {
    rmSync(dist, { recursive: true, force: true });
  }
});

test("índice: el grafo enlaza a la rama indexada", () => {
  const { rama } = seccionesConCodigos(pagina('<meta data-pagefind-meta="rama_grafo[content]" content="main"><h2>N</h2><p>/pose</p>'));
  assert.equal(rama, "main");
});

const PAGINAS = [
  { ruta: "/uuv/a/", titulo: "A", secciones: [["", "", ["/pose_objetivo"]], ["s", "Señales", ["/pose", "0x1F"]]] },
  { ruta: "/uuv/b/", titulo: "B", secciones: [["dos", "Dos", ["/pose_path"]]] },
  { ruta: "/uuv/c/", titulo: "C", secciones: [["ñ", "Tres", ["/POSE", "uuv_control"]]] },
];

test("búsqueda: primero lo igual, una fila por página y enlace a su sección", () => {
  const { filas, total } = buscarCodigos(PAGINAS, " /pose ");
  assert.equal(total, 3);
  assert.deepEqual(filas.map((f) => [f.titulo, f.href]), [["A", "/uuv/a/#s"], ["C", "/uuv/c/#%C3%B1"], ["B", "/uuv/b/#dos"]]);
  assert.equal(buscarCodigos(PAGINAS, "/pose", 1).filas.length, 1);
  assert.equal(buscarCodigos(PAGINAS, "/pose", 1).total, 3);
  assert.deepEqual(buscarCodigos(PAGINAS, "0x1f").filas.map((f) => [f.titulo, f.origen, f.extracto]), [["A", "0x1F", "Señales"]]);
  assert.equal(buscarCodigos(PAGINAS, "UUV_CONTROL").total, 1);
});

test("búsqueda: frases, palabras corrientes y textos cortos quedan para Pagefind", () => {
  for (const t of ["", "/", "/p", "control", "pose del robot", "/pose y /joy"]) assert.equal(pareceCodigo(t), false, t);
  for (const t of ["/pose", "/uuv/", "0x1F", "uuv_control", "STM32F4"]) assert.equal(pareceCodigo(t), true, t);
});

test("índice ajeno o de otra versión: se descarta", () => {
  for (const x of [null, {}, { v: 2, paginas: [] }, { v: 1 }, "<html>"]) assert.equal(leerIndice(x), null);
  assert.deepEqual(leerIndice({ v: 1, paginas: PAGINAS }), PAGINAS);
});

test("el índice se escribe en el build, después de Pagefind y antes de la lista de descarga", () => {
  const { scripts } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.match(scripts.build, /pagefind --site dist && node tools\/indice-codigos\.mjs && node tools\/lista-descarga\.mjs/);
});
