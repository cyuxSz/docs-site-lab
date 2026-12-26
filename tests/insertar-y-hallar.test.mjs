// Insertar varios bloques seguidos, escribir en una página nueva, encontrar una pieza por su nombre y entrar con GitHub caído.
import { test } from "node:test";
import assert from "node:assert/strict";
import { textoPlano, textoVisores } from "../lib/buscar-hardware.mjs";
import { buscarHardware } from "../lib/buscar-hardware.mjs";
import { manejarLogin } from "../lib/login-core.mjs";
import { mdDePlantilla } from "../lib/plantillas-pagina.mjs";
import { localizarBloques } from "../src/lib/bloques-md.ts";
import { prepararDom } from "./fixtures/dom-editor.mjs";

const dom = prepararDom();
const { montarCrepe } = await import("../src/lib/editor-visual-crepe.ts");
const { TextSelection } = await import("@milkdown/kit/prose/state");

const BOM = "```bom\nreferencia,descripcion,cantidad,costo_unitario\nU1,Regulador,2,3\n```\n";
const PDF = "```pdf\narchivo: 11111111-1111-4111-8111-111111111111\ntitulo: Hoja de datos\n```\n";

// `donde`: texto delante del que se pone el cursor, o «fin».
async function conEditor(md, donde, fn) {
  const raiz = dom.window.document.createElement("div");
  dom.window.document.body.append(raiz);
  const ed = await montarCrepe(raiz, md);
  const { doc, tr } = ed.vista.state;
  let pos = doc.content.size;
  if (donde !== "fin") doc.descendants((n, p) => void (n.isText && n.text.includes(donde) && (pos = p + n.text.indexOf(donde))));
  ed.vista.dispatch(tr.setSelection(donde === "fin" ? TextSelection.atEnd(doc) : TextSelection.create(doc, pos)));
  try {
    return await fn(ed);
  } finally {
    await ed.destruir();
  }
}
const escribir = (ed, texto) => ed.vista.dispatch(ed.vista.state.tr.insertText(texto));

test("dos o más bloques seguidos se ven todos: ninguno acaba dentro de la lista que venía detrás", async () => {
  const md = await conEditor(mdDePlantilla("Placa", "pinout"), "Placa", (ed) => {
    for (const b of [PDF, BOM, BOM]) assert.equal(ed.insertarMarkdown(b), true);
    return ed.getMarkdown();
  });
  assert.deepEqual(localizarBloques(md).map((b) => b.tipo), ["pdf", "bom", "bom"]);
  assert.ok(md.indexOf("```pdf") < md.indexOf("```bom") && md.lastIndexOf("```bom") < md.indexOf("## ¿Qué placa"), md);
  assert.match(md, /^- Nombre de la placa o del conector:$/m, "la lista de la plantilla queda igual");
});

test("un bloque puesto desde una lista, una cita o una tabla va debajo, y se dibuja", async () => {
  for (const [caso, md] of [["lista", "- uno\n- dos\n\nFinal.\n"], ["cita", "> uno\n\nFinal.\n"], ["tabla", "| uno | b |\n| --- | --- |\n| 1 | 2 |\n\nFinal.\n"]]) {
    const r = await conEditor(md, "uno", (ed) => (ed.insertarMarkdown(BOM), ed.getMarkdown()));
    assert.deepEqual(localizarBloques(r).map((b) => b.tipo), ["bom"], `${caso}\n${r}`);
    assert.ok(r.indexOf("```bom") > r.indexOf("uno") && r.indexOf("```bom") < r.indexOf("Final."), caso);
  }
});

test("en un párrafo: al principio va delante, a la mitad lo parte y al final va detrás", async () => {
  const poner = (donde, md = "Uno dos.\n") => conEditor(md, donde, (ed) => (ed.insertarMarkdown(BOM), ed.getMarkdown()));
  assert.equal(await poner("Uno"), `${BOM}\nUno dos.\n`);
  assert.equal((await poner("dos")).replace(/Uno +\n/, "Uno\n"), `Uno\n\n${BOM}\ndos.\n`);
  assert.equal(await poner("fin"), `Uno dos.\n\n${BOM}`);
});

test("lo que se escribe tras insertar un bloque queda debajo, no dentro del bloque ni en el título siguiente", async () => {
  const md = await conEditor("# T\n\n## Siguiente\n", "T", (ed) => (ed.insertarMarkdown(PDF), escribir(ed, "Nota."), ed.getMarkdown()));
  assert.equal(md, `# T\n\n${PDF}\nNota.\n\n## Siguiente\n`);
});

test("página recién creada: se escribe bajo el título, y abrirla sin escribir no la cambia", async () => {
  for (const plantilla of ["blanco", "pinout", "montaje"]) {
    const inicial = mdDePlantilla("Placa", plantilla);
    await conEditor(inicial, "Placa", (ed) => {
      const antes = ed.getMarkdown();
      ed.escribirBajoTitulo();
      assert.equal(ed.getMarkdown(), antes, "el párrafo vacío no se guarda");
      escribir(ed, "Lee la presión.");
      assert.ok(ed.getMarkdown().startsWith("# Placa\n\nLee la presión.\n"), ed.getMarkdown());
    });
  }
});

const MD = `# Montaje

| Pieza | Medida |
| --- | :-: |
| Tapa | 20 mm |

\`\`\`bom
referencia,descripcion,cantidad,costo_unitario,enlace
"R1,R2",Rodamiento de acero,2,3,https://tienda.ejemplo/abc
\`\`\`

\`\`\`pdf
archivo: 11111111-1111-4111-8111-111111111111
titulo: Plano del casco
\`\`\`
`;
const buscar = (consulta) =>
  buscarHardware({
    terminos: consulta.split(" "),
    consulta,
    login: "ana",
    proyectos: [{ id: "uuv", name: "UUV", disciplinas: { mecanica: {} } }],
    leerIndices: async () => [[{ slug: "montaje", titulo: "Montaje" }]],
    leerPaginas: async () => [{ titulo: "Montaje", md: MD }],
  });

test("una pieza se encuentra por su nombre en la lista de materiales, y un PDF por su título", async () => {
  for (const [consulta, extracto] of [["rodamiento", /R1 · R2 · Rodamiento de acero · 2 · 3/], ["plano casco", /Plano del casco/]]) {
    const { resultados } = await buscar(consulta);
    assert.equal(resultados.length, 1, consulta);
    assert.match(resultados[0].extracto, extracto);
  }
  for (const nada of ["11111111", "referencia", "costo_unitario", "tienda"]) assert.equal((await buscar(nada)).resultados.length, 0, `«${nada}» no se lee en la página`);
});

test("el extracto no enseña la línea de guiones de una tabla", () => {
  assert.equal(textoPlano(MD), "Montaje Pieza Medida Tapa 20 mm");
  assert.equal(textoPlano("a | b\n- | -\nc | d"), "a b c d");
  assert.equal(textoVisores("sin bloques"), "");
  for (const tipo of ["pdf", "kicad", "modelo"]) assert.equal(textoVisores(`\`\`\`${tipo}\n  titulo : Plano: casco \n\`\`\``), "Plano: casco", tipo);
  textoVisores("```bom\n".repeat(50_000));
});

test("con GitHub caído o contestando HTML, entrar responde una página que lo dice", async () => {
  const env = { GITHUB_CLIENT_ID: "x", GITHUB_CLIENT_SECRET: "x", SESSION_SECRET: "s".repeat(40), ALLOWED_USERS: "ana" };
  const cookie = `oauth_state=${encodeURIComponent(JSON.stringify({ state: "e", back: "/" }))}`;
  const real = globalThis.fetch;
  const json = (x) => Response.json(x);
  const casos = [
    async () => { throw new TypeError("sin red"); },
    async () => new Response("<html>Unicorn!</html>", { status: 502 }),
    async (url) => (String(url).includes("access_token") ? json({ access_token: "t" }) : new Response("<html>", { status: 503 })),
  ];
  try {
    for (const falso of casos) {
      globalThis.fetch = falso;
      const res = await manejarLogin(new Request("https://docs.ejemplo/auth/callback?state=e&code=c", { headers: { cookie } }), env, { continuar: async () => new Response("dentro") });
      assert.equal(res.status, 502);
      assert.match(await res.text(), /GitHub no responde[\s\S]*Reintentar/);
      assert.equal(res.headers.get("set-cookie"), null);
    }
  } finally {
    globalThis.fetch = real;
  }
});
