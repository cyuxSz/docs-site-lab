// Pruebas antes de desplegar, esquema previo a las migraciones, papelera con 50 revisiones y Markdown limpio.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { prepararDom } from "./fixtures/dom-editor.mjs";
import { archivosMigracion, crearD1 } from "./fixtures/d1-sqlite.mjs";
import { clienteD1 } from "../lib/almacen-d1.mjs";
import { crearHandler } from "../lib/hardware-core.mjs";
import { analizar, separarFrontmatter } from "../src/lib/importar-plan.ts";
import { crearImportacion } from "../src/lib/importar-cola.ts";
import { generarFrontmatterNotion } from "../tools/importar-notion.mjs";

const dom = prepararDom();
const { montarCrepe } = await import("../src/lib/editor-visual-crepe.ts");
const { crearRenderizador } = await import("../src/lib/hardware-md.ts");
const leer = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const WF = leer(".github/workflows/deploy-cloudflare.yml");

// ---------- despliegue ----------

test("deploy-cloudflare: npm test corre siempre, antes de tocar D1 y del build, y su fallo detiene el despliegue", () => {
  assert.ok(WF.includes("      - name: Pruebas\n        run: npm test\n      - name:"), "sin if ni continue-on-error");
  assert.ok(WF.indexOf("npm ci") < WF.indexOf("npm test"));
  assert.ok(WF.indexOf("npm test") < WF.indexOf("wrangler d1 execute"));
  assert.ok(WF.indexOf("npm test") < WF.indexOf("npm run build"));
  assert.doesNotMatch(WF, /if:.*(always|failure|cancelled)\(\)/);
});

test("deploy-cloudflare: la exportación del registro funciona con el esquema previo a cada migración desde 0004", () => {
  const consulta = WF.match(/--command "(SELECT [^"]+)"/)[1];
  const db = new DatabaseSync(":memory:");
  for (const archivo of archivosMigracion()) {
    db.exec(leer(`migrations/${archivo}`));
    if (archivo >= "0004") assert.deepEqual(db.prepare(consulta).all(), [], `con el esquema hasta ${archivo}`);
  }
});

// ---------- papelera ----------

test("restaurar-papelera: 50 revisiones vuelven en orden, con una sola inserción y en ≤ 50 sentencias", async () => {
  const SECRET = "s".repeat(40);
  const db = crearD1();
  const almacen = clienteD1(db);
  const proyectos = [{ id: "uuv", disciplinas: { electronica: { plantilla: "electronica", editores: ["edi"] } } }];
  const h = crearHandler({ env: { SESSION_SECRET: SECRET }, redis: almacen, proyectos });
  const sesion = Buffer.from(JSON.stringify({ login: "edi", exp: Date.now() + 864e5 })).toString("base64url");
  const firma = createHmac("sha256", SECRET).update(sesion).digest("base64url");
  const headers = { cookie: `docs_session=${encodeURIComponent(`${sesion}.${firma}`)}`, origin: "https://docs.example", "content-type": "application/json" };

  const restaurar = async (n) => {
    const slug = `pagina-${n}`;
    const revisiones = Array.from({ length: n }, (_, i) => ({ titulo: `T${i}`, md: `it's "${i}" ñ 🚤\n\\ \u0001`, autor: "edi", actualizado: "2026-01-01T00:00:00.000Z", version: n - i }));
    await almacen.exec([["HSET", "hw:papelera:uuv:electronica", `${slug}:1`, JSON.stringify({ titulo: "Página", md: "# Página", version: n + 1, revisiones })]]);
    const { stats } = db;
    const antes = stats.sentenciasEnBatch + stats.sueltas;
    const desde = stats.sql.length;
    const body = JSON.stringify({ proyecto: "uuv", disciplina: "electronica", accion: "restaurar-papelera", id: `${slug}:1` });
    const res = await h(new Request("https://docs.example/api/hardware/", { method: "POST", headers, body }));
    assert.equal(res.status, 200);
    const total = stats.sentenciasEnBatch + stats.sueltas - antes;
    const inserciones = stats.sql.slice(desde).filter((s) => /^INSERT INTO lista/.test(s)).length;
    const [guardadas] = await almacen.exec([["LRANGE", `hw:rev:uuv:electronica:${slug}`, 0, -1]]);
    assert.deepEqual(guardadas.map((r) => JSON.parse(r)), revisiones, "mismo orden y contenido");
    return { total, inserciones };
  };
  const una = await restaurar(1);
  const cincuenta = await restaurar(50);
  assert.equal(cincuenta.inserciones, 1);
  assert.ok(cincuenta.total <= 50, `${cincuenta.total} sentencias`);
  assert.equal(cincuenta.total, una.total, "no crece con las revisiones");
});

// ---------- importar: frontmatter ----------

const plan = (md) => analizar({ entradas: [{ ruta: "nota.md", bytes: new TextEncoder().encode(md) }], existentes: [] });

test("importar: el frontmatter de Notion no queda como texto; usa title y deja origen como enlace al final", async () => {
  const origen = "https://www.notion.so/Placa-(v2)-abc?x=1";
  const p = plan(`${generarFrontmatterNotion({ title: 'Placa "PDB"', description: "d", origen })}\n\n# Otro\n\nTexto.\n`);
  assert.equal(p.paginas[0].titulo, 'Placa "PDB"');
  assert.equal(p.paginas[0].md, "# Otro\n\nTexto.\n\n[Página original](https://www.notion.so/Placa-%28v2%29-abc?x=1)\n");
  // Lo mismo llega al servidor al ejecutar la importación.
  const escrito = [];
  const fetch = async (_url, init) => {
    escrito.push(JSON.parse(init.body));
    return Response.json({ pagina: { version: 1 } }, { status: init.method === "POST" ? 201 : 200 });
  };
  await crearImportacion({ plan: p, proyecto: "uuv", disciplina: "electronica", fetch, esperar: async () => {}, uuid: () => "id" }).ejecutar();
  assert.equal(escrito[0].titulo, 'Placa "PDB"');
  assert.equal(escrito[1].md, p.paginas[0].md);
});

test("importar: valores YAML con comillas simples, sin comillas y con comentario; sin title vale el encabezado", () => {
  assert.equal(separarFrontmatter("---\ntitle: 'L''eau'\n---\nx").titulo, "L'eau");
  assert.equal(separarFrontmatter("---\ntags:\n  - a\n- b\ntitle: Placa: v2 # nota\n---\nx").titulo, "Placa: v2");
  assert.equal(separarFrontmatter("---\ntitle: >-\n  largo\n---\nx").titulo, "");
  assert.equal(plan("---\nestado: x\n---\n# Hola\n").paginas[0].titulo, "Hola");
  assert.deepEqual(separarFrontmatter("---\norigen: https://a.b/\n---\n"), { titulo: "", md: "[Página original](https://a.b/)\n" });
});

test("importar: comentarios y blancos al principio del YAML, y comentarios tras valores entre comillas", () => {
  assert.deepEqual(separarFrontmatter('---\n# exportado\n\ntitle: "Placa #2 \\"v2\\"" # nota\norigen: \'https://a.b/#x\' # fuente\n---\nTexto\n'), {
    titulo: 'Placa #2 "v2"',
    md: "Texto\n\n[Página original](https://a.b/#x)\n",
  });
  assert.equal(separarFrontmatter("---\n\ntitle: 'L''eau # 1' # nota\n---\nx").titulo, "L'eau # 1");
  // Texto entre dos rayas: no se pierde aunque una línea parezca «clave: valor».
  const texto = "---\n\n# Aviso\n\nNota: revisar\n\n---\n\nMás\n";
  assert.deepEqual(separarFrontmatter(texto), { titulo: "", md: texto });
});

test("vt142 importar: los escapes de YAML entre comillas dobles se interpretan, también los que JSON no admite", () => {
  const titulo = (v) => separarFrontmatter(`---\ntitle: "${v}"\n---\nx`).titulo;
  assert.equal(titulo("Electr\\xF3nica"), "Electrónica");
  assert.equal(titulo("Electr\\u00f3nica"), "Electrónica");
  assert.equal(titulo("Robot \\U0001F916"), "Robot 🤖");
  assert.equal(titulo('Placa \\"v2\\" C:\\\\x41'), 'Placa "v2" C:\\x41');
  assert.equal(titulo("Raro \\q"), "Raro \\q");
  assert.equal(plan('---\ntitle: "Electr\\xF3nica"\n---\nx').paginas[0].slug, "electronica");
});

test("vt142 importar: una nota entre dos rayas se conserva aunque parezca «clave: valor»", () => {
  for (const nota of ["Nota: [Desconectar la batería](seguridad.md)", "Nota: desconectar la batería", "Nota: [Antes](a.md)\ntitle: Placa"]) {
    const md = `---\n${nota}\n---\nMontaje\n`;
    assert.deepEqual(separarFrontmatter(md), { titulo: "", md }, nota);
  }
  assert.equal(separarFrontmatter("---\ntags: [a, [b], c] # x\ntitle: Placa\n---\nx").titulo, "Placa");
});

test("importar: una advertencia o una lista entre dos rayas no se confunde con YAML y se conserva entera", () => {
  for (const dentro of [
    "\n# Advertencia\n\norigen: taller\n- Desconectar la batería\n",
    "\n# Advertencia\n\norigen: taller\n",
    "\n# Advertencia\n\norigen:\n- Desconectar la batería\n",
    "# Advertencia\ntitle: Placa\n- Desconectar la batería",
    "\n- Desconectar la batería\ntitle: Placa\n",
    "origen: taller\n- Desconectar la batería",
    "origen: taller\n  - Desconectar la batería",
    "\n# Advertencia\n\ntitle: Placa\n\n  - Desconectar la batería\n",
  ]) {
    const md = `---\n${dentro}\n---\n\nMontaje\n`;
    assert.deepEqual(separarFrontmatter(md), { titulo: "", md }, dentro);
    assert.equal(plan(md).paginas[0].md, md, dentro);
  }
  // Una lista bajo una clave sin valor sí es YAML, también con un comentario delante.
  assert.equal(separarFrontmatter("---\ntags:\n  - a\nnota: |\n  - b\ntitle: Placa\n---\nTexto\n").titulo, "Placa");
  assert.deepEqual(separarFrontmatter("---\n# exportado\ntags: # temas\n- a\ntitle: Placa\n---\nTexto\n"), { titulo: "Placa", md: "Texto\n" });
});

test("importar: una lista sin sangrar bajo | o >, o un title que solo es un comentario, no hacen perder la advertencia", () => {
  for (const dentro of [
    "# Advertencia\ntitle: Placa\nnota: |\n-\tDesconectar la batería",
    "# Advertencia\ntitle: Placa\nnota: >- # aviso\n\n- Desconectar la batería",
    "title: Placa\nnota: |\n\t- Desconectar la batería",
    "# Advertencia\ntitle: # sin titulo\n- Desconectar la batería",
    "\ntitle:   # sin titulo\n  - Desconectar la batería\n",
  ]) {
    const md = `---\n${dentro}\n---\n\nMontaje\n`;
    assert.deepEqual(separarFrontmatter(md), { titulo: "", md }, dentro);
    assert.equal(plan(md).paginas[0].md, md, dentro);
  }
  // Con sangría, el texto largo sí es YAML; un title vacío deja el título al encabezado y no estorba al origen.
  assert.deepEqual(separarFrontmatter("---\nnota: >- # aviso\n  - a\n  b\ntitle: Placa\n---\nTexto\n"), { titulo: "Placa", md: "Texto\n" });
  assert.deepEqual(separarFrontmatter("---\ntitle: # sin titulo\norigen: https://a.b/\n---\nTexto\n"), { titulo: "", md: "Texto\n\n[Página original](https://a.b/)\n" });
});

test("importar: un origen que no es http(s) no se convierte en enlace", () => {
  for (const o of ["javascript:alert(1)", '"data:text/html,x"', "no es url", "https://", ""]) {
    assert.equal(separarFrontmatter(`---\ntitle: T\norigen: ${o}\n---\nTexto\n`).md, "Texto\n", o);
  }
});

test("importar: una raya --- normal, sin cierre o con texto dentro no se toca", () => {
  for (const md of ["---\n\nTexto\n\n---\n\nMás\n", "---\ntitle: x\n", "---\nTexto suelto\n---\n", "# A\n\n---\ntitle: x\n---\n", "---\n---\nx"]) {
    assert.deepEqual(separarFrontmatter(md), { titulo: "", md });
  }
});

// ---------- <br> en el editor y en la lectura ----------

const html = (md) => crearRenderizador(dom.window).html(md);

async function idaVuelta(md, cambiar = () => {}) {
  const raiz = dom.window.document.createElement("div");
  dom.window.document.body.append(raiz);
  const ed = await montarCrepe(raiz, md);
  cambiar(ed.vista);
  const salida = ed.getMarkdown();
  await ed.destruir();
  return salida;
}

test("editor: los párrafos vacíos no guardan <br /> y la segunda vuelta sale igual", async () => {
  const conVacios = (v) => {
    const vacio = () => v.state.schema.nodes.paragraph.create();
    v.dispatch(v.state.tr.insert(v.state.doc.firstChild.nodeSize, [vacio(), vacio()]));
    v.dispatch(v.state.tr.insert(v.state.doc.content.size, vacio()));
  };
  const salida = await idaVuelta("Uno\n\nDos\n", conVacios);
  assert.equal(salida, "Uno\n\nDos\n");
  assert.equal(await idaVuelta(salida), salida);
});

test("editor: lo ya guardado con <br /> en celdas, párrafos, citas y listas sale limpio y estable", async () => {
  const salida = await idaVuelta("Uno\n\n<br />\n\nDos\n\n| a | b |\n| --- | --- |\n| <br /> | x |\n\n> <br />\n\n- <br />\n- z\n");
  assert.doesNotMatch(salida, /<br/);
  assert.match(salida, /^Uno\n\nDos\n\n\| a +\| b +\|\n\|[ -]+\|[ -]+\|\n\| +\| x +\|\n/);
  assert.match(salida, /z\n$/);
  assert.equal(await idaVuelta(salida), salida);
});

test("editor: una tarea vacía sigue siendo una tarea", async () => {
  const salida = await idaVuelta("- [ ] <br />\n- [x] Hecha\n");
  assert.doesNotMatch(salida, /<br/);
  assert.equal(html(salida).match(/type="checkbox"/g).length, 2);
  assert.equal(await idaVuelta(salida), salida);
});

test("editor: un <br> entre texto y el que está en un bloque de código se conservan", async () => {
  const md = "Uno<br>dos\n\n```html\n<br />\n```\n";
  assert.equal(await idaVuelta(md), md);
});

test("lectura: <br> guardado se ve como salto en párrafos y celdas", () => {
  assert.equal(html("Uno<br>dos<br/>tres<BR />"), "<p>Uno<br>dos<br>tres<br></p>\n");
  assert.equal(html("Uno\n\n<br />\n\nDos").replace(/\s+/g, ""), "<p>Uno</p><br><p>Dos</p>");
  assert.match(html("| a | b |\n| --- | --- |\n| x<br>y | <br /> |"), /<td>x<br>y<\/td>\s*<td><br><\/td>/);
  assert.match(html("`<br>`"), /<code>&lt;br&gt;<\/code>/);
});

test("lectura: <br> no abre otras etiquetas ni atributos", () => {
  const casos = [
    "<br onclick=alert(1)>",
    '<br class="x">',
    "<br><img src=x onerror=alert(1)>",
    "<br />\n<script>alert(1)</script>",
    "<br><br/onload=alert(1)>",
    '<img alt="<br>" src=x onerror=alert(1)>',
    "<<br>script>alert(1)</script>",
    "<br/ ><svg onload=alert(1)>",
    "&lt;br&gt;<iframe src=//x>",
  ];
  for (const md of casos) {
    const caja = dom.window.document.createElement("div");
    caja.innerHTML = html(md);
    for (const el of caja.querySelectorAll("*")) {
      assert.ok(["P", "BR"].includes(el.tagName), `${md}: <${el.tagName}>`);
      assert.equal(el.attributes.length, 0, md);
    }
  }
});
